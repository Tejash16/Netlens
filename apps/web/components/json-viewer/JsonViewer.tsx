'use client';

import * as React from 'react';
import { ChevronRight, Copy, Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Dependency-free JSON tree viewer: collapsible nodes, path copy, and a search
 * box that filters + auto-expands matching branches. Handles reasonably large
 * documents by collapsing deep nodes by default (depth > 1) rather than trying
 * to virtualize — good enough for API payloads; swap for a virtualized flat
 * model if you feed it multi-MB responses.
 */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export function JsonViewer({ data, className }: { data: unknown; className?: string }) {
  const [query, setQuery] = React.useState('');
  const parsed = React.useMemo<Json>(() => normalize(data), [data]);

  return (
    <div className={cn('flex h-full flex-col', className)}>
      <div className="mb-2 flex items-center gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter keys & values…"
          className="h-7 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />
      </div>
      <div className="flex-1 overflow-auto rounded-md border border-border bg-surface/50 p-2 font-mono text-xs leading-relaxed">
        <Node value={parsed} name={undefined} path="$" depth={0} query={query.trim().toLowerCase()} />
      </div>
    </div>
  );
}

function normalize(data: unknown): Json {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as Json;
    } catch {
      return data;
    }
  }
  return data as Json;
}

function matchesQuery(value: Json, name: string | undefined, q: string): boolean {
  if (!q) return true;
  if (name && name.toLowerCase().includes(q)) return true;
  if (value === null) return 'null'.includes(q);
  if (typeof value !== 'object') return String(value).toLowerCase().includes(q);
  if (Array.isArray(value)) return value.some((v) => matchesQuery(v, undefined, q));
  return Object.entries(value).some(([k, v]) => matchesQuery(v, k, q));
}

function Node({
  value,
  name,
  path,
  depth,
  query,
}: {
  value: Json;
  name: string | undefined;
  path: string;
  depth: number;
  query: string;
}) {
  const isContainer = value !== null && typeof value === 'object';
  const [open, setOpen] = React.useState(depth < 2);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (query) setOpen(true);
  }, [query]);

  if (query && !matchesQuery(value, name, query)) return null;

  const copyPath = () => {
    void navigator.clipboard?.writeText(path);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const label = name !== undefined && (
    <span className="text-[var(--json-key)]">
      {name}
      <span className="text-muted-foreground">: </span>
    </span>
  );

  if (!isContainer) {
    return (
      <div className="group flex items-start gap-1 pl-[var(--indent)]" style={{ ['--indent' as string]: `${depth * 12}px` }}>
        <span className="w-3 shrink-0" />
        <span className="break-all">
          {label}
          <Leaf value={value} />
        </span>
        <CopyBtn onClick={copyPath} copied={copied} />
      </div>
    );
  }

  const entries: [string, Json][] = Array.isArray(value)
    ? value.map((v, i) => [String(i), v])
    : Object.entries(value);
  const bracket = Array.isArray(value) ? ['[', ']'] : ['{', '}'];
  const count = entries.length;

  return (
    <div className="pl-[var(--indent)]" style={{ ['--indent' as string]: `${depth * 12}px` }}>
      <div className="group flex items-center gap-1">
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex h-4 w-3 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
          aria-label={open ? 'Collapse' : 'Expand'}
        >
          <ChevronRight className={cn('h-3 w-3 transition-transform', open && 'rotate-90')} />
        </button>
        <span className="cursor-pointer break-all" onClick={() => setOpen((o) => !o)}>
          {label}
          <span className="text-muted-foreground">{bracket[0]}</span>
          {!open && <span className="text-muted-foreground">{` ${count} `}</span>}
          {!open && <span className="text-muted-foreground">{bracket[1]}</span>}
        </span>
        <CopyBtn onClick={copyPath} copied={copied} />
      </div>
      {open && (
        <div>
          {entries.map(([k, v]) => (
            <Node
              key={k}
              value={v}
              name={Array.isArray(value) ? undefined : k}
              path={Array.isArray(value) ? `${path}[${k}]` : `${path}.${k}`}
              depth={depth + 1}
              query={query}
            />
          ))}
          <div className="pl-3 text-muted-foreground" style={{ marginLeft: `${depth * 12}px` }}>
            {bracket[1]}
          </div>
        </div>
      )}
    </div>
  );
}

function Leaf({ value }: { value: Json }) {
  if (value === null) return <span className="text-muted-foreground">null</span>;
  switch (typeof value) {
    case 'string':
      return <span className="text-[var(--json-string)]">&quot;{value}&quot;</span>;
    case 'number':
      return <span className="text-[var(--json-number)]">{value}</span>;
    case 'boolean':
      return <span className="text-[var(--json-boolean)]">{String(value)}</span>;
    default:
      return <span>{String(value)}</span>;
  }
}

function CopyBtn({ onClick, copied }: { onClick: () => void; copied: boolean }) {
  return (
    <button
      onClick={onClick}
      className="ml-1 opacity-0 transition-opacity group-hover:opacity-100"
      title="Copy path"
    >
      {copied ? (
        <Check className="h-3 w-3 text-status-success" />
      ) : (
        <Copy className="h-3 w-3 text-muted-foreground hover:text-foreground" />
      )}
    </button>
  );
}
