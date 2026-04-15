/**
 * Agent store — Zustand store for agent data.
 * Source of truth for agent state; OfficeBridge subscribes to drive PixiJS.
 */

import { create } from 'zustand';
import type { AgentRow, AgentStatus } from '@shared/types';
import { api } from '../lib/api';

interface AgentState {
  agents: Map<string, AgentRow>;
  isLoading: boolean;
  error: string | null;
}

interface AgentActions {
  fetchAgents: () => Promise<void>;
  setAgents: (list: AgentRow[]) => void;
  updateAgent: (id: string, patch: Partial<AgentRow>) => void;
  deleteAgent: (id: string) => void;
  onAgentEvent: (event: string, data: unknown) => void;
}

export const useAgentStore = create<AgentState & AgentActions>((set, get) => ({
  agents: new Map(),
  isLoading: false,
  error: null,

  fetchAgents: async () => {
    set({ isLoading: true, error: null });
    try {
      const data = await api.get<AgentRow[]>('/agents');
      const agents = new Map<string, AgentRow>();
      for (const agent of data) {
        agents.set(agent.id, agent);
      }
      set({ agents, isLoading: false });
    } catch (err) {
      set({
        isLoading: false,
        error: err instanceof Error ? err.message : 'Failed to fetch agents',
      });
    }
  },

  setAgents: (list) => {
    const agents = new Map<string, AgentRow>();
    for (const agent of list) {
      agents.set(agent.id, agent);
    }
    set({ agents });
  },

  updateAgent: (id, patch) => {
    const { agents } = get();
    const existing = agents.get(id);
    if (!existing) return;

    const updated = { ...existing, ...patch };
    const next = new Map(agents);
    next.set(id, updated);
    set({ agents: next });
  },

  deleteAgent: (id) => {
    const { agents } = get();
    const next = new Map(agents);
    next.delete(id);
    set({ agents: next });
  },

  /** WebSocket event handler placeholder — wired in Phase 2 */
  onAgentEvent: (event, data) => {
    const payload = data as Record<string, unknown>;
    const id = payload.id as string | undefined;
    if (!id) return;

    switch (event) {
      case 'agent:status_changed':
        get().updateAgent(id, { status: payload.status as AgentStatus });
        break;
      case 'agent:updated':
        get().updateAgent(id, payload as Partial<AgentRow>);
        break;
      case 'agent:deleted':
        get().deleteAgent(id);
        break;
      case 'agent:created': {
        const { agents } = get();
        const next = new Map(agents);
        next.set(id, payload as AgentRow);
        set({ agents: next });
        break;
      }
    }
  },
}));
