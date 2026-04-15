/**
 * Project store (#52) — Zustand store for project management.
 * Handles CRUD, active project tracking, and real-time WS event updates.
 */

import { create } from 'zustand';
import type { ProjectRow } from '@shared/types';
import { WS_EVENTS } from '@shared/constants';
import { api } from '../lib/api';
import type { ApiResponse } from '../lib/api';

interface ProjectState {
  readonly projects: readonly ProjectRow[];
  readonly activeProject: ProjectRow | null;
  readonly isLoading: boolean;
}

interface ProjectActions {
  fetchProjects: () => Promise<void>;
  createProject: (data: {
    name: string;
    description?: string;
    teamId?: string;
  }) => Promise<ProjectRow>;
  setActiveProject: (project: ProjectRow | null) => void;
  hydrate: (projects: ProjectRow[], activeProject: ProjectRow | null) => void;
  onProjectEvent: (event: string, data: unknown) => void;
}

export const useProjectStore = create<ProjectState & ProjectActions>((set, get) => ({
  projects: [],
  activeProject: null,
  isLoading: false,

  fetchProjects: async () => {
    set({ isLoading: true });
    try {
      const res = await api.get<ApiResponse<ProjectRow[]>>('/projects');
      set({ projects: res.data, isLoading: false });
    } catch {
      set({ isLoading: false });
    }
  },

  createProject: async (data) => {
    const res = await api.post<ApiResponse<ProjectRow>>('/projects', data);
    const project = res.data;
    set((s) => ({ projects: [...s.projects, project] }));
    return project;
  },

  setActiveProject: (project) => set({ activeProject: project }),

  hydrate: (projects, activeProject) => set({ projects, activeProject }),

  onProjectEvent: (event, data) => {
    const payload = data as Record<string, unknown>;

    switch (event) {
      case WS_EVENTS.PROJECT_CREATED: {
        const project = payload as unknown as ProjectRow;
        set((s) => ({ projects: [...s.projects, project] }));
        break;
      }

      case WS_EVENTS.PROJECT_UPDATED:
      case WS_EVENTS.PROJECT_PIPELINE_CHANGED: {
        const updated = payload as unknown as ProjectRow;
        set((s) => ({
          projects: s.projects.map((p) => (p.id === updated.id ? updated : p)),
          activeProject:
            s.activeProject?.id === updated.id ? updated : s.activeProject,
        }));
        break;
      }

      case WS_EVENTS.PROJECT_DELETED: {
        const { id } = payload as { id: string };
        set((s) => ({
          projects: s.projects.filter((p) => p.id !== id),
          activeProject: s.activeProject?.id === id ? null : s.activeProject,
        }));
        break;
      }

      case WS_EVENTS.PROJECT_FILE_UPLOADED:
      case WS_EVENTS.PROJECT_FILE_DELETED: {
        // File events — trigger a refetch for the affected project
        const projectId = payload.projectId as string | undefined;
        if (projectId && get().activeProject?.id === projectId) {
          get().fetchProjects();
        }
        break;
      }
    }
  },
}));
