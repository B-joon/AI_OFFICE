/**
 * System store (#52) — app-wide state: mobile detection, WS connection status,
 * health, queue status, and system/queue/provider event handling.
 */

import { create } from 'zustand';
import type { ConnectionStatus } from '../lib/ws-client';
import { WS_EVENTS } from '@shared/constants';
import { api } from '../lib/api';
import type { ApiResponse } from '../lib/api';

type MobileTab = 'chat' | 'office' | 'dashboard';

interface HealthStatus {
  readonly status: 'ok' | 'degraded' | 'critical';
  readonly postgres: boolean;
  readonly redis: boolean;
  readonly diskUsage: { readonly uploadDir: string; readonly totalBytes: number };
  readonly timestamp: string;
}

interface QueueCounts {
  readonly waiting: number;
  readonly active: number;
  readonly completed: number;
  readonly failed: number;
  readonly delayed?: number;
}

interface ProviderInfo {
  readonly provider: string;
  readonly isEnabled: boolean;
  readonly isConnected: boolean;
  readonly keyConfigured: boolean;
  readonly keyMasked: string | null;
  readonly rpmLimit: number | null;
  readonly tpmLimit: number | null;
  readonly maxConcurrent: number;
  readonly internalRatio: number;
}

interface SystemState {
  readonly isMobile: boolean;
  readonly activeTab: MobileTab;
  readonly connectionStatus: ConnectionStatus;
  readonly health: HealthStatus | null;
  readonly queueStatus: Record<string, QueueCounts> | null;
  readonly providers: readonly ProviderInfo[];
}

interface SystemActions {
  setActiveTab: (tab: MobileTab) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  fetchHealth: () => Promise<void>;
  fetchQueueStatus: () => Promise<void>;
  hydrateSystem: (data: {
    queue: Record<string, QueueCounts>;
    providers: ProviderInfo[];
  }) => void;
  onSystemEvent: (event: string, data: unknown) => void;
}

function checkMobile(): boolean {
  return window.matchMedia('(max-width: 768px)').matches;
}

export const useSystemStore = create<SystemState & SystemActions>((set) => {
  // Listen for viewport changes
  const mql = window.matchMedia('(max-width: 768px)');
  mql.addEventListener('change', (e) => {
    set({ isMobile: e.matches });
  });

  return {
    isMobile: checkMobile(),
    activeTab: 'chat',
    connectionStatus: 'disconnected',
    health: null,
    queueStatus: null,
    providers: [],

    setActiveTab: (tab) => set({ activeTab: tab }),

    setConnectionStatus: (status) => set({ connectionStatus: status }),

    fetchHealth: async () => {
      try {
        const res = await api.get<ApiResponse<HealthStatus>>('/system/health');
        set({ health: res.data });
      } catch {
        // Health check failed — mark critical
        set({
          health: {
            status: 'critical',
            postgres: false,
            redis: false,
            diskUsage: { uploadDir: '', totalBytes: 0 },
            timestamp: new Date().toISOString(),
          },
        });
      }
    },

    fetchQueueStatus: async () => {
      try {
        const res = await api.get<ApiResponse<Record<string, QueueCounts>>>(
          '/system/queue',
        );
        set({ queueStatus: res.data });
      } catch {
        // Silent fail
      }
    },

    hydrateSystem: (data) =>
      set({ queueStatus: data.queue, providers: data.providers }),

    onSystemEvent: (event, data) => {
      const payload = data as Record<string, unknown>;

      switch (event) {
        case WS_EVENTS.QUEUE_DLQ_ADDED: {
          // Refetch queue status on DLQ changes
          useSystemStore.getState().fetchQueueStatus();
          break;
        }

        case WS_EVENTS.PROVIDER_SETTINGS_CHANGED: {
          const updated = payload as unknown as ProviderInfo;
          set((s) => ({
            providers: s.providers.map((p) =>
              p.provider === updated.provider ? { ...p, ...updated } : p,
            ),
          }));
          break;
        }

        case WS_EVENTS.SYSTEM_ERROR:
        case WS_EVENTS.SYSTEM_NOTIFICATION: {
          // Handled by notificationStore via ws-handler
          break;
        }
      }
    },
  };
});
