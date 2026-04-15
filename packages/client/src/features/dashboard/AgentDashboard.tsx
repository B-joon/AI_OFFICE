/**
 * AgentDashboard (#53) — Agent card grid view with status filter
 * and create/detail modals.
 */

import { useState, useMemo } from 'react';
import type { AgentRow, AgentStatus } from '@shared/types';
import { useAgentStore } from '../../stores/agentStore';
import { AgentCard } from './AgentCard';
import { AgentCreateModal } from './AgentCreateModal';
import { AgentDetailModal } from './AgentDetailModal';

type FilterStatus = 'all' | AgentStatus;

const FILTER_OPTIONS: Array<{ value: FilterStatus; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'idle', label: 'Idle' },
  { value: 'working', label: 'Working' },
  { value: 'meeting', label: 'Meeting' },
  { value: 'offline', label: 'Offline' },
];

export function AgentDashboard() {
  const agents = useAgentStore((s) => s.agents);
  const [filter, setFilter] = useState<FilterStatus>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<AgentRow | null>(null);

  const filteredAgents = useMemo(() => {
    const list = Array.from(agents.values()).filter((a) => !a.isDeleting);
    if (filter === 'all') return list;
    return list.filter((a) => a.status === filter);
  }, [agents, filter]);

  const counts = useMemo(() => {
    const list = Array.from(agents.values()).filter((a) => !a.isDeleting);
    return {
      all: list.length,
      idle: list.filter((a) => a.status === 'idle').length,
      working: list.filter((a) => a.status === 'working').length,
      meeting: list.filter((a) => a.status === 'meeting').length,
      offline: list.filter((a) => a.status === 'offline').length,
    };
  }, [agents]);

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[var(--color-border)] px-3 py-2">
        <h2 className="text-sm font-semibold text-[var(--color-text)]">Agents</h2>
        <button
          onClick={() => setShowCreate(true)}
          className="rounded bg-[var(--color-primary)] px-2.5 py-1 text-xs font-medium text-white transition hover:bg-[var(--color-primary-hover)]"
        >
          + New
        </button>
      </div>

      {/* Status filter */}
      <div className="flex gap-1 overflow-x-auto border-b border-[var(--color-border)] px-3 py-2">
        {FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            onClick={() => setFilter(opt.value)}
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              filter === opt.value
                ? 'bg-[var(--color-primary)] text-white'
                : 'bg-[var(--color-bg)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            {opt.label} ({counts[opt.value as keyof typeof counts] ?? 0})
          </button>
        ))}
      </div>

      {/* Agent grid */}
      <div className="flex-1 overflow-y-auto p-3">
        {filteredAgents.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="text-xs text-[var(--color-text-muted)]">
              {filter === 'all' ? 'No agents yet' : `No ${filter} agents`}
            </p>
          </div>
        ) : (
          <div className="grid gap-2">
            {filteredAgents.map((agent) => (
              <AgentCard
                key={agent.id}
                agent={agent}
                onClick={setSelectedAgent}
              />
            ))}
          </div>
        )}
      </div>

      {/* Modals */}
      <AgentCreateModal open={showCreate} onClose={() => setShowCreate(false)} />
      <AgentDetailModal agent={selectedAgent} onClose={() => setSelectedAgent(null)} />
    </div>
  );
}
