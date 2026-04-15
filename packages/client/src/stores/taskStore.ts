/**
 * Task store (#52) — Zustand store for task management.
 * Handles CRUD, feedback (approve/reject/delegate), and real-time WS event updates.
 */

import { create } from 'zustand';
import type { TaskRow, TaskEventRow } from '@shared/types';
import { WS_EVENTS } from '@shared/constants';
import { api } from '../lib/api';
import type { ApiResponse } from '../lib/api';

interface TaskState {
  readonly tasks: readonly TaskRow[];
  readonly isLoading: boolean;
}

interface TaskActions {
  fetchTasks: (projectId: string) => Promise<void>;
  approveTask: (taskId: string) => Promise<void>;
  rejectTask: (taskId: string, feedback: string) => Promise<void>;
  delegateTask: (taskId: string, toAgentId: string, reason?: string) => Promise<void>;
  hydrate: (tasks: TaskRow[]) => void;
  onTaskEvent: (event: string, data: unknown) => void;
}

export const useTaskStore = create<TaskState & TaskActions>((set) => ({
  tasks: [],
  isLoading: false,

  fetchTasks: async (projectId) => {
    set({ isLoading: true });
    try {
      const res = await api.get<ApiResponse<TaskRow[]>>(
        `/tasks?projectId=${encodeURIComponent(projectId)}`,
      );
      set({ tasks: res.data, isLoading: false });
    } catch {
      set({ isLoading: false });
    }
  },

  approveTask: async (taskId) => {
    await api.post(`/tasks/${taskId}/approve`);
  },

  rejectTask: async (taskId, feedback) => {
    await api.post(`/tasks/${taskId}/reject`, { feedback });
  },

  delegateTask: async (taskId, toAgentId, reason) => {
    await api.post(`/tasks/${taskId}/delegate`, { toAgentId, reason });
  },

  hydrate: (tasks) => set({ tasks }),

  onTaskEvent: (event, data) => {
    const payload = data as Record<string, unknown>;

    switch (event) {
      case WS_EVENTS.TASK_CREATED: {
        const task = payload as unknown as TaskRow;
        set((s) => ({ tasks: [...s.tasks, task] }));
        break;
      }

      case WS_EVENTS.TASK_UPDATED:
      case WS_EVENTS.TASK_ASSIGNED:
      case WS_EVENTS.TASK_PROGRESS:
      case WS_EVENTS.TASK_COMPLETED:
      case WS_EVENTS.TASK_FAILED:
      case WS_EVENTS.TASK_PAUSED:
      case WS_EVENTS.TASK_RESUMED:
      case WS_EVENTS.TASK_APPROVED:
      case WS_EVENTS.TASK_REJECTED:
      case WS_EVENTS.TASK_DELEGATED:
      case WS_EVENTS.TASK_ESCALATED: {
        const updated = payload as unknown as TaskRow;
        set((s) => ({
          tasks: s.tasks.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)),
        }));
        break;
      }

      case WS_EVENTS.TASK_DELETED: {
        const { id } = payload as { id: string };
        set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
        break;
      }
    }
  },
}));
