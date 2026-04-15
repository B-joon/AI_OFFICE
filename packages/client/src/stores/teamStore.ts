/**
 * Team store (#52) — Zustand store for team management.
 * Handles fetch, create, and real-time WS event updates.
 */

import { create } from 'zustand';
import type { TeamRow } from '@shared/types';
import { api } from '../lib/api';
import type { ApiResponse } from '../lib/api';

// WS event names (team events not in shared constants yet)
const TEAM_EVENTS = {
  CREATED: 'team:created',
  UPDATED: 'team:updated',
  DELETED: 'team:deleted',
} as const;

interface TeamState {
  readonly teams: readonly TeamRow[];
  readonly isLoading: boolean;
}

interface TeamActions {
  fetchTeams: () => Promise<void>;
  createTeam: (data: {
    name: string;
    projectId: string;
    leadAgentId?: string;
  }) => Promise<TeamRow>;
  hydrate: (teams: TeamRow[]) => void;
  onTeamEvent: (event: string, data: unknown) => void;
}

export const useTeamStore = create<TeamState & TeamActions>((set) => ({
  teams: [],
  isLoading: false,

  fetchTeams: async () => {
    set({ isLoading: true });
    try {
      const res = await api.get<ApiResponse<TeamRow[]>>('/teams');
      set({ teams: res.data, isLoading: false });
    } catch {
      set({ isLoading: false });
    }
  },

  createTeam: async (data) => {
    const res = await api.post<ApiResponse<TeamRow>>('/teams', data);
    const team = res.data;
    set((s) => ({ teams: [...s.teams, team] }));
    return team;
  },

  hydrate: (teams) => set({ teams }),

  onTeamEvent: (event, data) => {
    const payload = data as Record<string, unknown>;

    switch (event) {
      case TEAM_EVENTS.CREATED: {
        const team = payload as unknown as TeamRow;
        set((s) => ({ teams: [...s.teams, team] }));
        break;
      }

      case TEAM_EVENTS.UPDATED: {
        const updated = payload as unknown as TeamRow;
        set((s) => ({
          teams: s.teams.map((t) => (t.id === updated.id ? updated : t)),
        }));
        break;
      }

      case TEAM_EVENTS.DELETED: {
        const { id } = payload as { id: string };
        set((s) => ({ teams: s.teams.filter((t) => t.id !== id) }));
        break;
      }
    }
  },
}));
