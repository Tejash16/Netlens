'use client';

import { Shuffle, Plus, GripVertical } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import type { Rule, RuleAction } from '@netlens/shared';

function actionSummary(a: RuleAction): string {
  switch (a.type) {
    case 'rewriteUrl': return `URL ~ ${a.pattern} → ${a.replacement}`;
    case 'rewriteHeader': return `${a.op} ${a.target} header ${a.name}`;
    case 'rewriteBody': return `${a.mode} ${a.target} body`;
    case 'rewriteQueryParam': return `${a.op} query ${a.name}`;
    case 'rewriteCookie': return `${a.op} cookie ${a.name}`;
    case 'redirect': return `redirect → ${a.toUrl} (${a.mode})`;
    case 'mockResponse': return `mock ${a.statusCode}`;
    case 'delay': return `delay ${a.ms}ms`;
    case 'drop': return 'drop request';
    case 'breakpoint': return `break on ${a.on.join(' + ')}`;
  }
}

export function RuleList({
  rules, editingId, onEdit, onToggle, onNew,
}: {
  rules: Rule[];
  editingId: string | null;
  onEdit: (id: string) => void;
  onToggle: (id: string) => void;
  onNew: () => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border p-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Shuffle className="h-4 w-4 text-primary" /> Rewrite Rules</h2>
          <p className="text-2xs text-muted-foreground">{rules.filter((r) => r.enabled).length} of {rules.length} active · evaluated by priority</p>
        </div>
        <Button variant="primary" size="sm" onClick={onNew}><Plus className="h-3.5 w-3.5" /> New rule</Button>
      </div>
      <div className="thin-scrollbar min-h-0 flex-1 overflow-auto p-2">
        {rules.map((rule) => (
          <button
            key={rule.id}
            onClick={() => onEdit(rule.id)}
            className={cn(
              'group mb-1.5 flex w-full items-start gap-2 rounded-lg border border-border p-2.5 text-left transition-colors',
              editingId === rule.id ? 'border-primary/50 bg-primary/5' : 'bg-surface/50 hover:bg-muted/40',
              !rule.enabled && 'opacity-60',
            )}
          >
            <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/40" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">{rule.name || 'Untitled rule'}</span>
                <span className="rounded bg-muted px-1 text-2xs text-muted-foreground">p{rule.priority}</span>
              </div>
              <p className="mt-0.5 truncate text-2xs text-muted-foreground">
                {rule.matcher.clauses.map((c) => `${c.field} ${c.op} ${c.value}`).join(' & ')}
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                {rule.actions.map((a, i) => (
                  <span key={i} className="rounded bg-accent px-1.5 py-0.5 text-2xs text-accent-foreground">{actionSummary(a)}</span>
                ))}
              </div>
            </div>
            <span
              role="switch"
              aria-checked={rule.enabled}
              onClick={(e) => { e.stopPropagation(); onToggle(rule.id); }}
              className={cn('mt-0.5 inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors', rule.enabled ? 'bg-primary' : 'bg-muted')}
            >
              <span className={cn('h-3 w-3 rounded-full bg-white transition-transform', rule.enabled && 'translate-x-3')} />
            </span>
          </button>
        ))}
        {rules.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No rules yet.</p>}
      </div>
    </div>
  );
}
