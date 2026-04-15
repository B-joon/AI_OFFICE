/**
 * TaskDashboard (#56) — Task list by project with status filter, sort,
 * and detail modal with approve/reject/delegate and subtask tree.
 */

import { useState, useMemo, useEffect } from 'react';
import type { TaskRow, TaskStatus } from '@shared/types';
import { useTaskStore } from '../../stores/taskStore';
import { useAgentStore } from '../../stores/agentStore';
import { api } from '../../lib/api';
import { TaskCard } from './TaskCard';
import { TaskTimeline } from './TaskTimeline';

type FilterStatus = 'all' | TaskStatus;
type SortKey = 'priority' | 'created';

const STATUS_FILTERS: Array<{ value: FilterStatus; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'review', label: 'Review' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
];

interface TaskDashboardProps {
  readonly projectId: string;
}

export function TaskDashboard({ projectId }: TaskDashboardProps) {
  const { tasks, isLoading, fetchTasks, approveTask, rejectTask, delegateTask } = useTaskStore();
  const agents = useAgentStore((s) => s.agents);

  const [filter, setFilter] = useState<FilterStatus>('all');
  const [sort, setSort] = useState<SortKey>('priority');
  const [selected, setSelected] = useState<TaskRow | null>(null);

  useEffect(() => {
    fetchTasks(projectId);
  }, [projectId, fetchTasks]);

  const projectTasks = useMemo(() => {
    let list = tasks.filter((t) => t.projectId === projectId);
    if (filter !== 'all') {
      list = list.filter((t) => t.status === filter);
    }
    if (sort === 'priority') {
      list = [...list].sort((a, b) => a.priority - b.priority);
    } else {
      list = [...list].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
    }
    return list;
  }, [tasks, projectId, filter, sort]);

  // Keep selected task in sync with store
  const selectedTask = selected
    ? tasks.find((t) => t.id === selected.id) ?? selected
    : null;

  return (
    <div className="space-y-3">
      {/* Filter + Sort bar */}
      <div className="flex items-center gap-3">
        <div className="flex flex-1 gap-1 overflow-x-auto">
          {STATUS_FILTERS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setFilter(opt.value)}
              className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-medium transition ${
                filter === opt.value
                  ? 'bg-[var(--color-primary)] text-white'
                  : 'bg-[var(--color-bg)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          className="rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-[11px] text-[var(--color-text)] outline-none"
        >
          <option value="priority">Priority</option>
          <option value="created">Newest</option>
        </select>
      </div>

      {/* Task list */}
      {isLoading ? (
        <p className="text-center text-xs text-[var(--color-text-muted)]">Loading tasks...</p>
      ) : projectTasks.length === 0 ? (
        <p className="text-center text-xs text-[var(--color-text-muted)]">
          {filter === 'all' ? 'No tasks yet' : `No ${filter.replace('_', ' ')} tasks`}
        </p>
      ) : (
        <div className="grid gap-2">
          {projectTasks
            .filter((t) => !t.parentTaskId)
            .map((task) => (
              <TaskCard key={task.id} task={task} onClick={setSelected} />
            ))}
        </div>
      )}

      {/* Detail modal */}
      {selectedTask && (
        <TaskDetailModal
          task={selectedTask}
          subtasks={tasks.filter((t) => t.parentTaskId === selectedTask.id)}
          agents={agents}
          onApprove={approveTask}
          onReject={rejectTask}
          onDelegate={delegateTask}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}

// ─── Task Detail Modal ───────────────────────────────────

interface TaskDetailModalProps {
  readonly task: TaskRow;
  readonly subtasks: readonly TaskRow[];
  readonly agents: Map<string, import('@shared/types').AgentRow>;
  readonly onApprove: (id: string) => Promise<void>;
  readonly onReject: (id: string, feedback: string) => Promise<void>;
  readonly onDelegate: (id: string, toAgentId: string, reason?: string) => Promise<void>;
  readonly onClose: () => void;
}

function TaskDetailModal({
  task,
  subtasks,
  agents,
  onApprove,
  onReject,
  onDelegate,
  onClose,
}: TaskDetailModalProps) {
  const [feedback, setFeedback] = useState('');
  const [delegateAgentId, setDelegateAgentId] = useState('');
  const [isActioning, setIsActioning] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);

  const assignedAgent = task.assignedAgentId ? agents.get(task.assignedAgentId) : null;
  const canFeedback = task.status === 'review';
  const canDelegate =
    task.status === 'assigned' || task.status === 'in_progress' || task.status === 'review';

  const availableAgents = Array.from(agents.values()).filter(
    (a) => a.status !== 'offline' && a.id !== task.assignedAgentId,
  );

  const handleApprove = async () => {
    setIsActioning(true);
    try {
      await onApprove(task.id);
    } catch (err) {
      console.error('Failed to approve:', err);
    } finally {
      setIsActioning(false);
    }
  };

  const handleReject = async () => {
    if (!feedback.trim()) return;
    setIsActioning(true);
    try {
      await onReject(task.id, feedback.trim());
      setFeedback('');
    } catch (err) {
      console.error('Failed to reject:', err);
    } finally {
      setIsActioning(false);
    }
  };

  const handleDelegate = async () => {
    if (!delegateAgentId) return;
    setIsActioning(true);
    try {
      await onDelegate(task.id, delegateAgentId);
      setDelegateAgentId('');
    } catch (err) {
      console.error('Failed to delegate:', err);
    } finally {
      setIsActioning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl bg-[var(--color-surface)] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="mb-4 flex items-start justify-between">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold text-[var(--color-text)]">{task.title}</h2>
            <div className="mt-1 flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
              <span>P{task.priority}</span>
              <span>&middot;</span>
              <span>{task.status.replace('_', ' ')}</span>
              {assignedAgent && (
                <>
                  <span>&middot;</span>
                  <span>{assignedAgent.name}</span>
                </>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="ml-2 text-[var(--color-text-muted)] transition hover:text-[var(--color-text)]"
          >
            &times;
          </button>
        </div>

        {/* Description */}
        {task.description && (
          <p className="mb-4 text-xs text-[var(--color-text-muted)]">{task.description}</p>
        )}

        {/* Result */}
        {task.result && (
          <div className="mb-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
            <p className="mb-1 text-[10px] font-medium text-[var(--color-text-muted)]">Result</p>
            <pre className="whitespace-pre-wrap text-xs text-[var(--color-text)]">
              {typeof task.result === 'object'
                ? (task.result as Record<string, unknown>).summary
                  ? String((task.result as Record<string, unknown>).summary)
                  : JSON.stringify(task.result, null, 2)
                : String(task.result)}
            </pre>
          </div>
        )}

        {/* Error */}
        {task.lastError && (
          <div className="mb-4 rounded-lg border border-[#ef4444]/30 bg-[#ef4444]/5 p-3">
            <p className="mb-1 text-[10px] font-medium text-[#ef4444]">Last Error</p>
            <p className="text-xs text-[var(--color-text)]">{task.lastError}</p>
          </div>
        )}

        {/* Action buttons */}
        {canFeedback && (
          <div className="mb-4 space-y-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
            <div className="flex gap-2">
              <button
                onClick={handleApprove}
                disabled={isActioning}
                className="rounded bg-[#22c55e] px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50"
              >
                Approve
              </button>
            </div>
            <textarea
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="Feedback for rejection..."
              rows={2}
              className="w-full resize-none rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-xs text-[var(--color-text)] outline-none"
            />
            <button
              onClick={handleReject}
              disabled={isActioning || !feedback.trim()}
              className="rounded bg-[#ef4444] px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50"
            >
              Reject
            </button>
          </div>
        )}

        {/* Delegate */}
        {canDelegate && availableAgents.length > 0 && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
            <select
              value={delegateAgentId}
              onChange={(e) => setDelegateAgentId(e.target.value)}
              className="flex-1 rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-xs text-[var(--color-text)] outline-none"
            >
              <option value="">Select agent...</option>
              {availableAgents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.role})
                </option>
              ))}
            </select>
            <button
              onClick={handleDelegate}
              disabled={isActioning || !delegateAgentId}
              className="shrink-0 rounded bg-[#3b82f6] px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50"
            >
              Delegate
            </button>
          </div>
        )}

        {/* Subtask tree */}
        {subtasks.length > 0 && (
          <div className="mb-4">
            <p className="mb-2 text-xs font-medium text-[var(--color-text-muted)]">
              Subtasks ({subtasks.length})
            </p>
            <div className="space-y-1 border-l-2 border-[var(--color-border)] pl-3">
              {subtasks.map((st) => {
                const stAgent = st.assignedAgentId ? agents.get(st.assignedAgentId) : null;
                return (
                  <div
                    key={st.id}
                    className="rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1.5"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[var(--color-text)]">{st.title}</span>
                      <span className="text-[10px] text-[var(--color-text-muted)]">
                        {st.status}
                      </span>
                    </div>
                    {stAgent && (
                      <p className="text-[10px] text-[var(--color-text-muted)]">
                        &rarr; {stAgent.name}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Timeline toggle */}
        <div className="border-t border-[var(--color-border)] pt-3">
          <button
            onClick={() => setShowTimeline(!showTimeline)}
            className="text-xs font-medium text-[var(--color-primary)] hover:underline"
          >
            {showTimeline ? 'Hide Timeline' : 'Show Timeline'}
          </button>
          {showTimeline && (
            <div className="mt-3">
              <TaskTimeline taskId={task.id} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
