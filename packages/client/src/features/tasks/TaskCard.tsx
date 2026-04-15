/**
 * TaskCard (#56) — Individual task card with status badge,
 * assigned agent, progress bar, and priority indicator.
 */

import type { TaskRow, TaskStatus } from '@shared/types';
import { useAgentStore } from '../../stores/agentStore';

const STATUS_CONFIG: Record<TaskStatus, { color: string; label: string }> = {
  pending: { color: '#6b7280', label: 'Pending' },
  assigned: { color: '#3b82f6', label: 'Assigned' },
  in_progress: { color: '#6366f1', label: 'In Progress' },
  review: { color: '#f59e0b', label: 'Review' },
  completed: { color: '#22c55e', label: 'Completed' },
  failed: { color: '#ef4444', label: 'Failed' },
};

const PRIORITY_CONFIG: Record<number, { label: string; color: string }> = {
  1: { label: 'P1', color: '#ef4444' },
  2: { label: 'P2', color: '#f59e0b' },
  3: { label: 'P3', color: '#3b82f6' },
  4: { label: 'P4', color: '#6b7280' },
};

function getProgressPercent(task: TaskRow): number {
  const meta = task.metadata as Record<string, unknown> | null;
  if (meta?.progress !== undefined) return Math.min(100, Math.max(0, Number(meta.progress)));

  switch (task.status) {
    case 'pending': return 0;
    case 'assigned': return 10;
    case 'in_progress': return 50;
    case 'review': return 80;
    case 'completed': return 100;
    case 'failed': return 0;
    default: return 0;
  }
}

interface TaskCardProps {
  readonly task: TaskRow;
  readonly onClick: (task: TaskRow) => void;
}

export function TaskCard({ task, onClick }: TaskCardProps) {
  const agents = useAgentStore((s) => s.agents);
  const agent = task.assignedAgentId ? agents.get(task.assignedAgentId) : null;
  const status = STATUS_CONFIG[task.status];
  const priority = PRIORITY_CONFIG[task.priority] ?? PRIORITY_CONFIG[3];
  const progress = getProgressPercent(task);
  const showProgress =
    task.status !== 'pending' && task.status !== 'completed' && task.status !== 'failed';

  return (
    <button
      onClick={() => onClick(task)}
      className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-left transition hover:border-[var(--color-primary)] hover:bg-[var(--color-surface-hover)]"
    >
      {/* Header: priority + title + status badge */}
      <div className="flex items-start gap-2">
        <span className="shrink-0 text-[11px] font-bold" style={{ color: priority.color }}>
          {priority.label}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--color-text)]">
          {task.title}
        </span>
        <span
          className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium text-white"
          style={{ backgroundColor: status.color }}
        >
          {status.label}
        </span>
      </div>

      {/* Agent */}
      {agent && (
        <p className="mt-1 text-[11px] text-[var(--color-text-muted)]">&rarr; {agent.name}</p>
      )}

      {/* Progress bar */}
      {showProgress && (
        <div className="mt-2">
          <div className="h-1.5 w-full rounded-full bg-[var(--color-bg)]">
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${progress}%`, backgroundColor: status.color }}
            />
          </div>
        </div>
      )}

      {/* Meta */}
      <div className="mt-1.5 flex items-center gap-2 text-[10px] text-[var(--color-text-muted)]">
        <span>{task.complexity}</span>
        {task.depth > 0 && <span>depth:{task.depth}</span>}
      </div>
    </button>
  );
}
