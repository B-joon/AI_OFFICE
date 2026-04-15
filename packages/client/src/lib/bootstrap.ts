/**
 * Bootstrap (#52) — On app start: call GET /api/system/bootstrap → distribute
 * response data to each Zustand store for hydration.
 * Flow: bootstrap complete → WS connect → receive incremental events.
 */

import type {
  AgentRow,
  ProjectRow,
  TeamRow,
  MeetingRow,
  BudgetSettingsRow,
  OfficeLayout,
} from '@shared/types';
import { api } from './api';
import type { ApiResponse } from './api';
import { wsClient } from './ws-client';
import { startWsHandler } from './ws-handler';
import { useAgentStore } from '../stores/agentStore';
import { useProjectStore } from '../stores/projectStore';
import { useTaskStore } from '../stores/taskStore';
import { useMeetingStore } from '../stores/meetingStore';
import { useTeamStore } from '../stores/teamStore';
import { useBudgetStore } from '../stores/budgetStore';
import { useSystemStore } from '../stores/systemStore';
import { useOfficeStore } from '../stores/officeStore';

interface BootstrapData {
  agents: AgentRow[];
  projects: ProjectRow[];
  teams: TeamRow[];
  activeProject: ProjectRow | null;
  activeMeetings: MeetingRow[];
  budget: {
    settings: BudgetSettingsRow | null;
    todayUsage: number;
    usagePercent: number;
  };
  providers: Array<{
    provider: string;
    isEnabled: boolean;
    isConnected: boolean;
    keyConfigured: boolean;
    keyMasked: string | null;
    rpmLimit: number | null;
    tpmLimit: number | null;
    maxConcurrent: number;
    internalRatio: number;
  }>;
  queue: Record<string, Record<string, number>>;
  officeLayout: OfficeLayout;
}

let bootstrapped = false;

/**
 * Fetch bootstrap data from server and hydrate all stores.
 * After hydration, starts the WebSocket connection.
 */
export async function bootstrap(): Promise<void> {
  if (bootstrapped) return;

  try {
    const res = await api.get<ApiResponse<BootstrapData>>('/system/bootstrap');
    const data = res.data;

    // Hydrate each store
    useAgentStore.getState().setAgents(data.agents);
    useProjectStore.getState().hydrate(data.projects, data.activeProject);
    useTeamStore.getState().hydrate(data.teams);
    useMeetingStore.getState().hydrate(data.activeMeetings);
    useBudgetStore.getState().hydrate(data.budget);
    useSystemStore.getState().hydrateSystem({
      queue: data.queue as Record<string, { waiting: number; active: number; completed: number; failed: number }>,
      providers: data.providers,
    });
    useOfficeStore.getState().initScene(data.officeLayout);

    bootstrapped = true;

    // Start WS handler + connect after bootstrap completes
    startWsHandler();
    wsClient.connect();

    // Sync WS connection status → systemStore
    wsClient.onStatus((status) => {
      useSystemStore.getState().setConnectionStatus(status);
    });
  } catch (err) {
    console.error('[bootstrap] Failed to load initial data:', err);
    throw err;
  }
}

/**
 * Re-bootstrap: called on system:full_refresh WS event.
 * Re-fetches all data and re-hydrates stores.
 */
export async function rebootstrap(): Promise<void> {
  bootstrapped = false;
  try {
    const res = await api.get<ApiResponse<BootstrapData>>('/system/bootstrap');
    const data = res.data;

    useAgentStore.getState().setAgents(data.agents);
    useProjectStore.getState().hydrate(data.projects, data.activeProject);
    useTeamStore.getState().hydrate(data.teams);
    useMeetingStore.getState().hydrate(data.activeMeetings);
    useBudgetStore.getState().hydrate(data.budget);
    useSystemStore.getState().hydrateSystem({
      queue: data.queue as Record<string, { waiting: number; active: number; completed: number; failed: number }>,
      providers: data.providers,
    });
    useOfficeStore.getState().initScene(data.officeLayout);

    bootstrapped = true;
  } catch (err) {
    console.error('[rebootstrap] Failed to re-hydrate:', err);
  }
}
