/**
 * AgentCard (#53) — Individual agent card with status dot, role badge,
 * current task info, and model display.
 */

import type { AgentRow, AgentStatus } from '@shared/types';

const STATUS_COLORS: Record<AgentStatus, string> = {
  idle: 'bg-[#22c55e]',
  working: 'bg-[#3b82f6]',
  meeting: 'bg-[#f59e0b]',
  learning: 'bg-[#a855f7]',
  offline: 'bg-[#6b7280]',
};

const STATUS_LABELS: Record<AgentStatus, string> = {
  idle: 'Idle',
  working: 'Working',
  meeting: 'In Meeting',
  learning: 'Learning',
  offline: 'Offline',
};

const ROLE_LABELS: Record<string, string> = {
  secretary: 'Secretary',
  developer: 'Developer',
  designer: 'Designer',
  planner: 'Planner',
  reviewer: 'Reviewer',
  researcher: 'Researcher',
  custom: 'Custom',
};

interface AgentCardProps {
  readonly agent: AgentRow;
  readonly onClick: (agent: AgentRow) => void;
}

export function AgentCard({ agent, onClick }: AgentCardProps) {
  return (
    <button
      onClick={() => onClick(agent)}
      className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-left transition hover:border-[var(--color-primary)] hover:bg-[var(--color-surface-hover)]"
    >
      {/* Header: status dot + name + role badge */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span
            className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_COLORS[agent.status]}`}
            title={STATUS_LABELS[agent.status]}
          />
          <span className="truncate text-sm font-semibold text-[var(--color-text)]">
            {agent.name}
          </span>
        </div>
        <span className="shrink-0 rounded bg-[var(--color-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
          {ROLE_LABELS[agent.role] ?? agent.role}
        </span>
      </div>

      {/* Status label */}
      <p className="mt-1 text-xs text-[var(--color-text-muted)]">
        {STATUS_LABELS[agent.status]}
      </p>

      {/* Current task indicator */}
      {agent.currentTaskId && (
        <div className="mt-2">
          <p className="truncate text-[11px] text-[var(--color-text-muted)]">
            Working on task...
          </p>
          <div className="mt-1 h-1 w-full rounded-full bg-[var(--color-bg)]">
            <div
              className="h-full animate-pulse rounded-full bg-[var(--color-primary)]"
              style={{ width: '60%' }}
            />
          </div>
        </div>
      )}

      {/* Model info */}
      {agent.llmModel && (
        <p className="mt-2 truncate text-[10px] text-[var(--color-text-muted)]">
          {agent.llmModel}
        </p>
      )}
    </button>
  );
}
