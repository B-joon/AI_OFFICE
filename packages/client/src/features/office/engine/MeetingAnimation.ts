/**
 * MeetingAnimation (#57) — orchestrates character movement for meetings.
 *
 * meeting:started  → move participant agents to meeting room seats via BFS path
 * meeting:ended    → return all participants to their desks
 *
 * Uses OfficeBridge.moveToMeetingRoom / moveToDesk under the hood.
 */

import type { OfficeBridge } from './OfficeBridge';
import { useOfficeStore } from '../../../stores/officeStore';

interface ActiveMeeting {
  meetingId: string;
  roomId: string;
  /** agentId → seatIndex assignment */
  seatMap: Map<string, number>;
}

export class MeetingAnimation {
  private readonly bridge: OfficeBridge;
  /** meetingId → ActiveMeeting tracking */
  private activeMeetings = new Map<string, ActiveMeeting>();

  constructor(bridge: OfficeBridge) {
    this.bridge = bridge;
  }

  /**
   * Start a meeting — move participants to the meeting room.
   * Assigns each participant a seat (round-robin) and triggers BFS path movement.
   */
  startMeeting(
    meetingId: string,
    roomId: string,
    participantIds: string[],
  ): void {
    // Skip if already tracking this meeting
    if (this.activeMeetings.has(meetingId)) return;

    const room = useOfficeStore.getState().getMeetingRoom(roomId);
    if (!room) return;

    const seatMap = new Map<string, number>();

    for (let i = 0; i < participantIds.length; i++) {
      const agentId = participantIds[i];
      const seatIndex = i % room.seats.length;
      seatMap.set(agentId, seatIndex);

      this.bridge.moveToMeetingRoom(agentId, roomId, seatIndex);
    }

    this.activeMeetings.set(meetingId, { meetingId, roomId, seatMap });
  }

  /**
   * End a meeting — return all participants to their desks.
   */
  endMeeting(meetingId: string): void {
    const meeting = this.activeMeetings.get(meetingId);
    if (!meeting) return;

    for (const agentId of meeting.seatMap.keys()) {
      this.bridge.moveToDesk(agentId);
    }

    this.activeMeetings.delete(meetingId);
  }

  /** Check if an agent is currently in a meeting room. */
  isInMeeting(agentId: string): boolean {
    for (const meeting of this.activeMeetings.values()) {
      if (meeting.seatMap.has(agentId)) return true;
    }
    return false;
  }

  /** Clean up all tracking state. */
  destroy(): void {
    this.activeMeetings.clear();
  }
}
