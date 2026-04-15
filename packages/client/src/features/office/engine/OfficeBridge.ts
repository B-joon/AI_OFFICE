/**
 * OfficeBridge — bridges Zustand agentStore + WS events → PixiJS sprites.
 * Pure class (not a React component).
 *
 * Data flows:
 *   1. agentStore change → syncAgents → add/update/remove sprites
 *   2. WS events (via ws-handler) → canvas-only effects:
 *      - chat:streaming      → "..." speech bubble
 *      - chat:streaming_end  → hide bubble
 *      - task:progress       → progress % speech bubble (100ms debounce)
 *      - agent:level_up      → star celebration effect
 *      - meeting:started     → BFS move to meeting room
 *      - meeting:ended       → return to desks
 */

import type { Container, Texture } from 'pixi.js';
import type { AgentRow, AgentStatus, OfficeLayout, WsEvent } from '@shared/types';
import { WS_EVENTS } from '@shared/constants';
import { AgentSprite } from './AgentSprite';
import { MeetingAnimation } from './MeetingAnimation';
import { buildTileTypeMap, buildBlockedTiles } from './TileMapBuilder';
import { getWalkableTiles, type TilePos, type TileType } from './pathfinding';
import { useAgentStore } from '../../../stores/agentStore';
import { useOfficeStore } from '../../../stores/officeStore';
import { wsClient } from '../../../lib/ws-client';
import { TILE_SIZE } from './constants';

/** Debounce interval for task:progress speech bubble updates. */
const PROGRESS_DEBOUNCE_MS = 100;

export class OfficeBridge {
  private sprites = new Map<string, AgentSprite>();
  private characterLayer: Container;
  private characterTextures: Map<string, Texture>;
  private layout: OfficeLayout;
  private tileMap: TileType[][];
  private blockedTiles: Set<string>;
  private walkableTiles: TilePos[];
  private unsubAgentStore: (() => void) | null = null;
  private unsubWs: (() => void) | null = null;
  private rafId: number | null = null;
  private pendingUpdates: Array<() => void> = [];
  private lastSeq = 0;
  private meetingAnim: MeetingAnimation;

  /** Per-agent debounce timer for task:progress speech bubbles. */
  private progressTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    characterLayer: Container,
    characterTextures: Map<string, Texture>,
    layout: OfficeLayout,
  ) {
    this.characterLayer = characterLayer;
    this.characterTextures = characterTextures;
    this.layout = layout;
    this.tileMap = buildTileTypeMap(layout);
    this.blockedTiles = buildBlockedTiles(layout);
    this.walkableTiles = getWalkableTiles(this.tileMap, this.blockedTiles);
    this.meetingAnim = new MeetingAnimation(this);

    // Initialize officeStore with layout
    useOfficeStore.getState().initScene(layout);
  }

  /** Start listening to agentStore and WS events, sync sprites. */
  start(): void {
    // Initial sync from current store state
    const agents = useAgentStore.getState().agents;
    for (const [, agent] of agents) {
      this.addOrUpdateSprite(agent);
    }

    // Subscribe to agentStore changes
    this.unsubAgentStore = useAgentStore.subscribe((state, prevState) => {
      if (state.agents === prevState.agents) return;
      this.scheduleBatchUpdate(() => this.syncAgents(state.agents, prevState.agents));
    });

    // Subscribe to raw WS messages for canvas-specific events
    this.unsubWs = wsClient.onMessage((raw) => {
      this.handleWsForCanvas(raw);
    });
  }

  /** Stop listening and clean up. */
  stop(): void {
    if (this.unsubAgentStore) {
      this.unsubAgentStore();
      this.unsubAgentStore = null;
    }
    if (this.unsubWs) {
      this.unsubWs();
      this.unsubWs = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    for (const timer of this.progressTimers.values()) {
      clearTimeout(timer);
    }
    this.progressTimers.clear();
    this.meetingAnim.destroy();
    for (const sprite of this.sprites.values()) {
      sprite.destroy({ children: true });
    }
    this.sprites.clear();
  }

  /** Called from PixiJS ticker — update all agent sprites. */
  tick(deltaSec: number): void {
    for (const sprite of this.sprites.values()) {
      sprite.tick(deltaSec, this.walkableTiles, this.tileMap, this.blockedTiles);
    }
  }

  /** Get sprite by agent ID. */
  getSprite(agentId: string): AgentSprite | undefined {
    return this.sprites.get(agentId);
  }

  /** Move an agent to a meeting room seat. */
  moveToMeetingRoom(agentId: string, roomId: string, seatIndex: number): void {
    const sprite = this.sprites.get(agentId);
    if (!sprite) return;

    const room = this.layout.meetingRooms.find((r) => r.id === roomId);
    if (!room || seatIndex >= room.seats.length) return;

    const seat = room.seats[seatIndex];
    sprite.moveTo({ col: seat.x, row: seat.y }, this.tileMap, this.blockedTiles);
  }

  /** Move an agent back to their desk. */
  moveToDesk(agentId: string): void {
    const sprite = this.sprites.get(agentId);
    if (!sprite) return;

    const desk = useOfficeStore.getState().getAgentDesk(agentId);
    if (!desk) return;

    const seatTile = this.getDeskSeatTile(desk);
    sprite.moveTo(seatTile, this.tileMap, this.blockedTiles);
  }

  // ── WS → Canvas event handling ─────────────────────────────

  /**
   * Handle raw WS messages for canvas-only effects.
   * Validates seq (drop stale), then routes canvas-relevant events.
   */
  private handleWsForCanvas(raw: string): void {
    let wsEvent: WsEvent;
    try {
      wsEvent = JSON.parse(raw);
    } catch {
      return;
    }

    // Drop stale events
    if (typeof wsEvent.seq !== 'number' || wsEvent.seq <= this.lastSeq) {
      return;
    }
    this.lastSeq = wsEvent.seq;

    const event = wsEvent.event;
    const data = wsEvent.data as Record<string, unknown>;

    // Batch canvas updates via requestAnimationFrame
    this.scheduleBatchUpdate(() => {
      this.dispatchCanvasEvent(event, data);
    });
  }

  private dispatchCanvasEvent(event: string, data: Record<string, unknown>): void {
    switch (event) {
      // ── Chat streaming → "..." speech bubble ──
      case WS_EVENTS.CHAT_STREAMING: {
        const agentId = data.agentId as string | undefined;
        const isTyping = data.isTyping as boolean | undefined;
        if (!agentId) break;
        const sprite = this.sprites.get(agentId);
        if (!sprite) break;

        if (isTyping !== false) {
          sprite.showSpeechBubble('...');
        }
        break;
      }

      case WS_EVENTS.CHAT_STREAMING_END: {
        const agentId = data.agentId as string | undefined;
        if (!agentId) break;
        this.sprites.get(agentId)?.hideSpeechBubble();
        break;
      }

      // ── Task progress → percentage speech bubble (100ms debounce) ──
      case WS_EVENTS.TASK_PROGRESS: {
        const agentId = data.agentId as string | undefined;
        const progress = data.progress as number | undefined;
        if (!agentId || progress == null) break;

        // Clear previous debounce timer for this agent
        const prev = this.progressTimers.get(agentId);
        if (prev) clearTimeout(prev);

        this.progressTimers.set(
          agentId,
          setTimeout(() => {
            this.progressTimers.delete(agentId);
            const sprite = this.sprites.get(agentId);
            if (!sprite) return;
            const pct = Math.max(0, Math.min(100, Math.round(progress)));
            sprite.showSpeechBubble(`${pct}%`, 3);
          }, PROGRESS_DEBOUNCE_MS),
        );
        break;
      }

      // ── Agent status changed → canvas reaction ──
      case WS_EVENTS.AGENT_STATUS_CHANGED: {
        const agentId = data.id as string | undefined;
        const status = data.status as AgentStatus | undefined;
        if (!agentId || !status) break;
        const sprite = this.sprites.get(agentId);
        if (!sprite) break;

        // Status is already updated via agentStore → syncAgents.
        // Handle meeting room movement specifically:
        if (status === 'meeting') {
          // Meeting room movement handled by meeting:started event
        } else if (status === 'idle' || status === 'working') {
          // If agent was in a meeting, return to desk (meeting:ended handles bulk)
          if (!this.meetingAnim.isInMeeting(agentId)) {
            this.moveToDesk(agentId);
          }
        }
        break;
      }

      // ── Meeting events → room movement ──
      case WS_EVENTS.MEETING_STARTED: {
        const meetingId = data.id as string | undefined;
        const roomId = data.roomId as string | undefined;
        const participantIds = data.participantIds as string[] | undefined;
        if (!meetingId || !roomId || !participantIds) break;

        this.meetingAnim.startMeeting(meetingId, roomId, participantIds);
        break;
      }

      case WS_EVENTS.MEETING_ENDED: {
        const meetingId = data.id as string | undefined;
        if (!meetingId) break;

        this.meetingAnim.endMeeting(meetingId);
        break;
      }

      // ── Agent level up → celebration effect ──
      case WS_EVENTS.TASK_APPROVED: {
        // task:approved may carry level_up data
        const agentId = data.agentId as string | undefined;
        const levelUp = data.levelUp as boolean | undefined;
        if (agentId && levelUp) {
          this.sprites.get(agentId)?.showEffect('levelUp');
        }
        break;
      }

      // ── Task completed → done effect ──
      case WS_EVENTS.TASK_COMPLETED: {
        const agentId = data.agentId as string | undefined;
        if (agentId) {
          this.sprites.get(agentId)?.showEffect('done');
        }
        break;
      }

      // ── Task failed → error effect ──
      case WS_EVENTS.TASK_FAILED: {
        const agentId = data.agentId as string | undefined;
        if (agentId) {
          this.sprites.get(agentId)?.showEffect('error');
        }
        break;
      }
    }
  }

  // ── Agent store sync ───────────────────────────────────────

  private syncAgents(current: Map<string, AgentRow>, prev: Map<string, AgentRow>): void {
    // Find added or updated agents
    for (const [id, agent] of current) {
      const prevAgent = prev.get(id);
      if (!prevAgent) {
        this.addOrUpdateSprite(agent);
      } else if (prevAgent !== agent) {
        this.updateSpriteState(id, agent, prevAgent);
      }
    }

    // Find removed agents
    for (const id of prev.keys()) {
      if (!current.has(id)) {
        this.removeSprite(id);
      }
    }
  }

  private addOrUpdateSprite(agent: AgentRow): void {
    if (this.sprites.has(agent.id)) {
      const sprite = this.sprites.get(agent.id)!;
      sprite.setAgentStatus(agent.status);
      return;
    }

    // Determine character texture
    const config = agent.characterConfig;
    const spriteId = config?.spriteId ?? 'char_0';
    const palette = config?.colorPalette ?? 'palette_0';
    const deskId = config?.deskId ?? 'desk-1';

    const texture = this.characterTextures.get(spriteId);
    if (!texture) return;

    // Find desk assignment
    const desk = this.layout.desks.find((d) => d.id === deskId);
    const startTile = desk
      ? this.getDeskSeatTile(desk)
      : { col: 2, row: 2 };

    // Assign desk in officeStore
    if (desk) {
      useOfficeStore.getState().assignDesk(agent.id, desk);
    }

    const sprite = new AgentSprite(
      agent.id,
      agent.name,
      texture,
      palette,
      startTile,
    );
    sprite.setAgentStatus(agent.status);

    this.sprites.set(agent.id, sprite);
    this.characterLayer.addChild(sprite);
  }

  private updateSpriteState(id: string, agent: AgentRow, prev: AgentRow): void {
    const sprite = this.sprites.get(id);
    if (!sprite) return;

    if (agent.status !== prev.status) {
      sprite.setAgentStatus(agent.status);

      // Auto-move based on status
      if (agent.status === 'idle' || agent.status === 'working') {
        if (!this.meetingAnim.isInMeeting(id)) {
          this.moveToDesk(id);
        }
      }
    }
  }

  private removeSprite(id: string): void {
    const sprite = this.sprites.get(id);
    if (!sprite) return;
    this.characterLayer.removeChild(sprite);
    sprite.destroy({ children: true });
    this.sprites.delete(id);
  }

  private getDeskSeatTile(desk: { position: { x: number; y: number }; facing: string }): TilePos {
    const cx = desk.position.x + 1;
    switch (desk.facing) {
      case 'down':
        return { col: cx, row: desk.position.y + 2 };
      case 'up':
        return { col: cx, row: desk.position.y - 1 };
      case 'left':
        return { col: desk.position.x - 1, row: desk.position.y + 1 };
      case 'right':
        return { col: desk.position.x + 3, row: desk.position.y + 1 };
      default:
        return { col: cx, row: desk.position.y + 2 };
    }
  }

  /** Batch updates via requestAnimationFrame to avoid per-event re-renders. */
  private scheduleBatchUpdate(fn: () => void): void {
    this.pendingUpdates.push(fn);
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(() => {
        const updates = [...this.pendingUpdates];
        this.pendingUpdates = [];
        this.rafId = null;
        for (const update of updates) {
          update();
        }
      });
    }
  }
}
