'use client';

import * as React from 'react';
import { Shuffle } from 'lucide-react';
import { ResizableGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable';
import { RuleList } from '@/components/rules/RuleList';
import { RuleEditor } from '@/components/rules/RuleEditor';
import { useRuleStore } from '@/stores/rule-store';
import { SAMPLE_RULES } from '@/lib/sample-rules';
import type { Rule } from '@netlens/shared';

/**
 * Rules screen — the manipulation surface. List on the left, visual builder on
 * the right. Seeds from SAMPLE_RULES; in production the list is fed by the
 * `/workspaces/:id/rules` API through TanStack Query and mutations POST/PUT
 * back (the shape is identical, so swapping the store for the query cache is
 * mechanical).
 */
export default function RulesPage() {
  const { rules, setRules, upsert, editingId, setEditing, toggleEnabled } = useRuleStore();

  React.useEffect(() => {
    if (rules.length === 0) setRules(SAMPLE_RULES);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const editing: Rule | null =
    editingId === '__new__' ? null : rules.find((r) => r.id === editingId) ?? null;
  const isEditing = editingId !== null;

  const save = (rule: Rule) => {
    upsert(rule);
    setEditing(null);
  };

  return (
    <ResizableGroup
      panels={[
        { id: 'list', initial: 480, min: 360 },
        { id: 'editor', initial: 560, min: 380 },
      ]}
    >
      <ResizablePanel id="list" className="border-r border-border">
        <RuleList
          rules={rules}
          editingId={editingId}
          onEdit={(id) => setEditing(id)}
          onToggle={toggleEnabled}
          onNew={() => setEditing('__new__')}
        />
      </ResizablePanel>
      <ResizableHandle leftId="list" rightId="editor" />
      <ResizablePanel id="editor" grow>
        {isEditing ? (
          <RuleEditor key={editingId} rule={editing} onSave={save} onCancel={() => setEditing(null)} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
            <Shuffle className="h-6 w-6 opacity-50" />
            Select a rule to edit, or create a new one
          </div>
        )}
      </ResizablePanel>
    </ResizableGroup>
  );
}
