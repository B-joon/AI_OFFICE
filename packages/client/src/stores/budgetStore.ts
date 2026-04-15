/**
 * Budget store (#52) — Zustand store for budget management.
 * Handles fetch, update, reset, and real-time WS event updates.
 */

import { create } from 'zustand';
import type { BudgetSettingsRow } from '@shared/types';
import { WS_EVENTS } from '@shared/constants';
import { api } from '../lib/api';
import type { ApiResponse } from '../lib/api';

interface BudgetState {
  readonly settings: BudgetSettingsRow | null;
  readonly todayUsage: number;
  readonly usagePercent: number;
  readonly isLoading: boolean;
}

interface BudgetActions {
  fetchBudget: () => Promise<void>;
  updateBudget: (data: {
    dailyLimitUsd?: number;
    warningThreshold?: number;
    blockThreshold?: number;
    allowOverBudget?: boolean;
    resetHour?: number;
    timezone?: string;
    scope?: string;
  }) => Promise<void>;
  resetBudget: () => Promise<void>;
  hydrate: (budget: {
    settings: BudgetSettingsRow | null;
    todayUsage: number;
    usagePercent: number;
  }) => void;
  onBudgetEvent: (event: string, data: unknown) => void;
}

export const useBudgetStore = create<BudgetState & BudgetActions>((set) => ({
  settings: null,
  todayUsage: 0,
  usagePercent: 0,
  isLoading: false,

  fetchBudget: async () => {
    set({ isLoading: true });
    try {
      const res = await api.get<ApiResponse<{
        settings: BudgetSettingsRow;
        todayUsage: number;
        usagePercent: number;
      }>>('/budget');
      set({
        settings: res.data.settings,
        todayUsage: res.data.todayUsage,
        usagePercent: res.data.usagePercent,
        isLoading: false,
      });
    } catch {
      set({ isLoading: false });
    }
  },

  updateBudget: async (data) => {
    await api.patch('/budget', data);
  },

  resetBudget: async () => {
    await api.post('/budget/reset');
  },

  hydrate: (budget) =>
    set({
      settings: budget.settings,
      todayUsage: budget.todayUsage,
      usagePercent: budget.usagePercent,
    }),

  onBudgetEvent: (event, data) => {
    const payload = data as Record<string, unknown>;

    switch (event) {
      case WS_EVENTS.BUDGET_WARNING: {
        const usage = payload.todayUsage as number | undefined;
        const percent = payload.usagePercent as number | undefined;
        if (usage !== undefined) set({ todayUsage: usage });
        if (percent !== undefined) set({ usagePercent: percent });
        break;
      }

      case WS_EVENTS.BUDGET_EXCEEDED: {
        const usage = payload.todayUsage as number | undefined;
        const percent = payload.usagePercent as number | undefined;
        if (usage !== undefined) set({ todayUsage: usage });
        if (percent !== undefined) set({ usagePercent: percent });
        break;
      }

      case WS_EVENTS.BUDGET_RESET: {
        set({ todayUsage: 0, usagePercent: 0 });
        break;
      }

      case WS_EVENTS.BUDGET_UPDATED: {
        const updated = payload as unknown as BudgetSettingsRow;
        set({ settings: updated });
        break;
      }
    }
  },
}));
