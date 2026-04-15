/**
 * TaskTimeline (#56) — Event-based timeline for a task.
 * Shows chronological events: created -> assigned -> in_progress -> review -> completed/failed.
 */

import { useState, useEffect } from 'react';
import type { TaskEventRow } from '@shared/types';
import { useAgentStore } from '../../stores/agentStore';
import { api } from '../../lib/api';
import type { ApiResponse } from '../../lib/api';

const EVENT_CONFIG: Record<string, { label: string; color: string }> = {
  created: { label: 'Created', color: '#6b7280' },
  assigned: { label: 'Assigned', color: '#3b82f6' },
  started: { label: 'Started', color: '#6366f1' },
  progress: { label: 'Progress', color: '#8b5cf6' },
  review_requested: { label: 'Review Requested', color: '#f59e0b' },
  completed: { label: 'Completed', color: '#22c55e' },
  failed: { label: 'Failed', color: '#ef4444' },
  retried: { label: 'Retried', color: '#f59e0b' },
  escalated: { label: 'Escalated', color: '#ef4444' },
  approved: { label: 'Approved', color: '#22c55e' },
  rejected: { label: 'Rejected', color: '#ef4444' },
  delegated: { label: 'Delegated', color: '#3b82f6' },
  paused: { label: 'Paused', color: '#f59e0b' },
  resumed: { label: 'Resumed', color: '#22c55e' },
  level_up: { label: 'Level Up', color: '#a855f7' },
};

function formatTime(date: Date | string): string {
  return new Date(date).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface TaskTimelineProps {
  readonly taskId: string;
}

export function TaskTimeline({ taskId }: TaskTimelineProps) {
  const agents = useAgentStore((s) => s.agents);
  const [events, setEvents] = useState<TaskEventRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    api
      .get<ApiResponse<TaskEventRow[]>>(`/tasks/${taskId}/events?limit=50`)
      .then((res) => {
        if (!cancelled) setEvents(res.data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  if (isLoading) {
    return <p className="text-xs text-[var(--color-text-muted)]">Loading timeline...</p>;
  }

  if (events.length === 0) {
    return <p className="text-xs text-[var(--color-text-muted)]">No events yet</p>;
  }

  return (
    <div className="space-y-2">
      {events.map((ev) => {
        const config = EVENT_CONFIG[ev.eventType] ?? {
          label: ev.eventType,
          color: '#6b7280',
        };
        const agent = ev.agentId ? agents.get(ev.agentId) : null;
        const detail =
          ev.data && typeof ev.data === 'object'
            ? (ev.data as Record<string, unknown>).message ??
              (ev.data as Record<string, unknown>).feedback ??
              null
            : null;

        return (
          <div key={ev.id} className="flex gap-3">
            {/* Dot */}
            <div className="flex flex-col items-center">
              <div
                className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: config.color }}
              />
              <div className="w-px flex-1 bg-[var(--color-border)]" />
            </div>

            {/* Content */}
            <div className="min-w-0 pb-3">
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-medium" style={{ color: config.color }}>
                  {config.label}
                </span>
                {agent && (
                  <span className="text-[10px] text-[var(--color-text-muted)]">
                    by {agent.name}
                  </span>
                )}
              </div>
              {detail && (
                <p className="mt-0.5 text-[11px] text-[var(--color-text-muted)]">
                  {String(detail)}
                </p>
              )}
              <p className="mt-0.5 text-[10px] text-[var(--color-text-muted)]">
                {formatTime(ev.createdAt)}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
