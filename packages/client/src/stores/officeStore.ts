/**
 * Office store — Zustand store for PixiJS canvas-specific state.
 * Holds layout data and exposes actions for character position/state management.
 * OfficeBridge subscribes to agentStore and calls these actions.
 */

import { create } from 'zustand';
import type { OfficeLayout, DeskSlot, MeetingRoom } from '@shared/types';

interface CharacterPosition {
  col: number;
  row: number;
}

interface OfficeState {
  layout: OfficeLayout | null;
  /** agentId → assigned desk slot */
  agentDeskMap: Map<string, DeskSlot>;
  /** agentId → current tile position */
  characterPositions: Map<string, CharacterPosition>;
}

interface OfficeActions {
  initScene: (layout: OfficeLayout) => void;
  assignDesk: (agentId: string, desk: DeskSlot) => void;
  moveCharacter: (agentId: string, pos: CharacterPosition) => void;
  getMeetingRoom: (roomId: string) => MeetingRoom | undefined;
  getAgentDesk: (agentId: string) => DeskSlot | undefined;
}

export const useOfficeStore = create<OfficeState & OfficeActions>((set, get) => ({
  layout: null,
  agentDeskMap: new Map(),
  characterPositions: new Map(),

  initScene: (layout) => {
    set({ layout });
  },

  assignDesk: (agentId, desk) => {
    const next = new Map(get().agentDeskMap);
    next.set(agentId, desk);
    set({ agentDeskMap: next });
  },

  moveCharacter: (agentId, pos) => {
    const next = new Map(get().characterPositions);
    next.set(agentId, pos);
    set({ characterPositions: next });
  },

  getMeetingRoom: (roomId) => {
    return get().layout?.meetingRooms.find((r) => r.id === roomId);
  },

  getAgentDesk: (agentId) => {
    return get().agentDeskMap.get(agentId);
  },
}));
