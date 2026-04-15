/**
 * Notification store (#58) — Toast + Banner state management.
 * Tracks notification history and active banner/toast display state.
 */

import { create } from 'zustand';
import type { NotificationLevel } from '@shared/types';

interface NotificationItem {
  readonly id: string;
  readonly level: NotificationLevel;
  readonly title: string;
  readonly message: string;
  readonly timestamp: string;
  readonly dismissed: boolean;
  readonly source: string;
}

interface BannerState {
  readonly level: NotificationLevel;
  readonly title: string;
  readonly message: string;
}

interface NotificationState {
  /** All notification history (for dashboard Alerts tab). */
  readonly notifications: readonly NotificationItem[];
  /** Active toasts (bottom-right stack, max 5). */
  readonly toasts: readonly NotificationItem[];
  /** Current banner (top fixed, 1 at a time, null = hidden). */
  readonly banner: BannerState | null;
}

interface NotificationActions {
  addNotification: (level: NotificationLevel, title: string, message: string, source?: string) => void;
  dismissToast: (id: string) => void;
  dismissNotification: (id: string) => void;
  setBanner: (level: NotificationLevel, title: string, message: string) => void;
  clearBanner: () => void;
  clearAll: () => void;
}

const MAX_TOASTS = 5;
const MAX_HISTORY = 100;

let seqId = 0;

export const useNotificationStore = create<NotificationState & NotificationActions>(
  (set, get) => ({
    notifications: [],
    toasts: [],
    banner: null,

    addNotification: (level, title, message, source = '') => {
      const id = `notif-${++seqId}-${Date.now()}`;
      const item: NotificationItem = {
        id,
        level,
        title,
        message,
        timestamp: new Date().toISOString(),
        dismissed: false,
        source,
      };

      set((s) => {
        // Add to history (cap at MAX_HISTORY)
        const notifications = [item, ...s.notifications].slice(0, MAX_HISTORY);

        // Add to toasts (cap at MAX_TOASTS, drop oldest if full)
        const toasts =
          s.toasts.length >= MAX_TOASTS
            ? [...s.toasts.slice(1), item]
            : [...s.toasts, item];

        return { notifications, toasts };
      });

      // Auto-dismiss toast after 5s
      setTimeout(() => {
        get().dismissToast(id);
      }, 5_000);
    },

    dismissToast: (id) => {
      set((s) => ({
        toasts: s.toasts.filter((t) => t.id !== id),
      }));
    },

    dismissNotification: (id) => {
      set((s) => ({
        notifications: s.notifications.map((n) =>
          n.id === id ? { ...n, dismissed: true } : n,
        ),
      }));
    },

    setBanner: (level, title, message) => {
      const current = get().banner;
      // Priority: error > warning > info > success
      const priority: Record<NotificationLevel, number> = {
        error: 3,
        warning: 2,
        info: 1,
        success: 0,
      };

      // Only replace if new priority >= current
      if (current === null || priority[level] >= priority[current.level]) {
        set({ banner: { level, title, message } });
      }
    },

    clearBanner: () => set({ banner: null }),

    clearAll: () => set({ notifications: [], toasts: [], banner: null }),
  }),
);
