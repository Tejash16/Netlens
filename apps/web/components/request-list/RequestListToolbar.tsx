'use client';

import * as React from 'react';
import { Search, Star, Zap, AlertTriangle, Rows3, LayoutGrid, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useFlowStore, type StatusClass } from '@/stores/flow-store';
import type { Protocol } from '@netlens/shared';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const PROTOCOLS: Protocol[] = ['h2', 'h3', 'http/1.1', 'websocket', 'grpc', 'sse'];
const STATUS_CLASSES: { key: StatusClass; label: string }[] = [
  { key: 'success', label: '2xx' },
  { key: 'redirect', label: '3xx' },
  { key: 'clientError', label: '4xx' },
  { key: 'serverError', label: '5xx' },
];

export function RequestListToolbar() {
  const {
    filters, setSearch, toggleMethod, toggleProtocol, toggleStatusClass,
    setFilterFlag, resetFilters, grouped, toggleGrouped,
  } = useFlowStore();

  const anyFilter =
    filters.search ||
    filters.methods.size ||
    filters.protocols.size ||
    filters.statusClasses.size ||
    filters.favoritesOnly ||
    filters.mockedOnly ||
    filters.errorsOnly;

  return (
    <div className="flex flex-col gap-2 border-b border-border bg-surface/40 px-3 py-2">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={filters.search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by URL, host, status, tag…"
            className="h-8 w-full rounded-md border border-border bg-surface pl-8 pr-8 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          {filters.search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <FilterToggle active={filters.favoritesOnly} onClick={() => setFilterFlag('favoritesOnly', !filters.favoritesOnly)} title="Favorites only">
          <Star className={cn('h-3.5 w-3.5', filters.favoritesOnly && 'fill-current')} />
        </FilterToggle>
        <FilterToggle active={filters.mockedOnly} onClick={() => setFilterFlag('mockedOnly', !filters.mockedOnly)} title="Mocked only">
          <Zap className="h-3.5 w-3.5" />
        </FilterToggle>
        <FilterToggle active={filters.errorsOnly} onClick={() => setFilterFlag('errorsOnly', !filters.errorsOnly)} title="Errors only">
          <AlertTriangle className="h-3.5 w-3.5" />
        </FilterToggle>
        <FilterToggle active={grouped} onClick={toggleGrouped} title={grouped ? 'Ungroup' : 'Group by domain'}>
          {grouped ? <Rows3 className="h-3.5 w-3.5" /> : <LayoutGrid className="h-3.5 w-3.5" />}
        </FilterToggle>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {METHODS.map((m) => (
          <Chip key={m} active={filters.methods.has(m)} onClick={() => toggleMethod(m)}>{m}</Chip>
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        {STATUS_CLASSES.map((s) => (
          <Chip key={s.key} active={filters.statusClasses.has(s.key)} onClick={() => toggleStatusClass(s.key)}>{s.label}</Chip>
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        {PROTOCOLS.map((p) => (
          <Chip key={p} active={filters.protocols.has(p)} onClick={() => toggleProtocol(p)}>{p === 'http/1.1' ? 'H1' : p.toUpperCase()}</Chip>
        ))}
        {anyFilter && (
          <button onClick={resetFilters} className="ml-auto text-2xs text-muted-foreground hover:text-foreground">
            Clear all
          </button>
        )}
      </div>
    </div>
  );
}

function FilterToggle({ active, onClick, title, children }: { active: boolean; onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={cn(
        'inline-flex h-8 w-8 items-center justify-center rounded-md border border-border transition-colors',
        active ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'rounded px-2 py-0.5 font-mono text-2xs font-medium transition-colors',
        active ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}
