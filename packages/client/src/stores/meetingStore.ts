/**
 * Meeting store (#52) — Zustand store for meeting management.
 * Handles fetch, start/cancel, and real-time WS event updates.
 */

import { create } from 'zustand';
import type { MeetingRow } from '@shared/types';
import { WS_EVENTS } from '@shared/constants';
import { api } from '../lib/api';
import type { ApiResponse } from '../lib/api';

interface MeetingState {
  readonly meetings: readonly MeetingRow[];
  readonly isLoading: boolean;
}

interface MeetingActions {
  fetchMeetings: (projectId?: string) => Promise<void>;
  startMeeting: (data: {
    type: string;
    projectId: string;
    teamId?: string;
    agenda?: string;
  }) => Promise<MeetingRow>;
  cancelMeeting: (meetingId: string) => Promise<void>;
  hydrate: (meetings: MeetingRow[]) => void;
  onMeetingEvent: (event: string, data: unknown) => void;
}

export const useMeetingStore = create<MeetingState & MeetingActions>((set) => ({
  meetings: [],
  isLoading: false,

  fetchMeetings: async (projectId) => {
    set({ isLoading: true });
    try {
      const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
      const res = await api.get<ApiResponse<MeetingRow[]>>(`/meetings${query}`);
      set({ meetings: res.data, isLoading: false });
    } catch {
      set({ isLoading: false });
    }
  },

  startMeeting: async (data) => {
    const res = await api.post<ApiResponse<MeetingRow>>('/meetings', data);
    const meeting = res.data;
    set((s) => ({ meetings: [...s.meetings, meeting] }));
    return meeting;
  },

  cancelMeeting: async (meetingId) => {
    await api.post(`/meetings/${meetingId}/cancel`);
  },

  hydrate: (meetings) => set({ meetings }),

  onMeetingEvent: (event, data) => {
    const payload = data as Record<string, unknown>;

    switch (event) {
      case WS_EVENTS.MEETING_STARTED: {
        const meeting = payload as unknown as MeetingRow;
        // Update or add
        set((s) => {
          const exists = s.meetings.some((m) => m.id === meeting.id);
          return exists
            ? { meetings: s.meetings.map((m) => (m.id === meeting.id ? meeting : m)) }
            : { meetings: [...s.meetings, meeting] };
        });
        break;
      }

      case WS_EVENTS.MEETING_ENDED: {
        const updated = payload as unknown as MeetingRow;
        set((s) => ({
          meetings: s.meetings.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
        }));
        break;
      }

      case WS_EVENTS.MEETING_TRANSCRIPT: {
        // Transcript events don't change meeting state — UI can subscribe directly
        break;
      }
    }
  },
}));
