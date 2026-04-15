/**
 * AgentSprite — PixiJS Container representing a single agent character.
 * Contains: animated sprite + name label + status icon + speech bubble.
 * Uses HSV palette swap via colorize.ts.
 */

import {
  Container,
  Sprite,
  Graphics,
  Texture,
  Text,
  Rectangle,
} from 'pixi.js';
import type { AgentStatus } from '@shared/types';
import { AnimationController, type AnimFrame } from './AnimationController';
import { getColorizedImageData, type ColorValue } from './colorize';
import { findPath, type TilePos, type TileType } from './pathfinding';
import {
  CharacterState,
  Direction,
  TILE_SIZE,
  CHAR_FRAME_W,
  CHAR_FRAME_H,
  CHAR_SHEET_COLS,
  CHAR_SHEET_ROWS,
  WALK_SPEED_PX_PER_SEC,
  CHARACTER_ANCHOR_X,
  CHARACTER_ANCHOR_Y,
  OFFLINE_ALPHA,
  WANDER_PAUSE_MIN_SEC,
  WANDER_PAUSE_MAX_SEC,
  HUE_SHIFT_MIN_DEG,
  HUE_SHIFT_RANGE_DEG,
} from './constants';

const STATUS_ICONS: Record<AgentStatus, string> = {
  idle: '',
  working: '\u2328',    // keyboard
  meeting: '\ud83d\udcac', // speech balloon (meeting)
  learning: '\ud83d\udcda', // books
  offline: '\ud83d\udd34', // red circle
};

const NAME_STYLE = {
  fontSize: 9,
  fill: 0xffffff,
  fontFamily: 'monospace',
  stroke: { color: 0x000000, width: 2 },
} as const;

const STATUS_STYLE = {
  fontSize: 8,
  fill: 0xffffff,
} as const;

const BUBBLE_STYLE = {
  fontSize: 8,
  fill: 0x333333,
  fontFamily: 'monospace',
} as const;

const EFFECT_STYLE = {
  fontSize: 12,
  fill: 0xffffff,
} as const;

/** Duration constants for canvas-only transition effects (not saved to DB). */
const EFFECT_DONE_DURATION_SEC = 2;
const EFFECT_ERROR_DURATION_SEC = 3;

/** Generate a ColorValue from a palette string (e.g. "palette_0") */
function paletteToColor(palette: string): ColorValue {
  const idx = parseInt(palette.replace('palette_', ''), 10) || 0;
  const h = HUE_SHIFT_MIN_DEG + (idx * HUE_SHIFT_RANGE_DEG) / 6;
  return { h, s: 20, b: 0, c: 0 };
}

/** Canvas-only effect types (transient visual states, not persisted to DB). */
export type CanvasEffect = 'levelUp' | 'error' | 'done';

export class AgentSprite extends Container {
  readonly agentId: string;
  private readonly anim: AnimationController;
  private readonly charSprite: Sprite;
  private readonly nameLabel: Text;
  private readonly statusIcon: Text;

  // Speech bubble (shown for typing "...", progress, etc.)
  private readonly bubbleContainer: Container;
  private readonly bubbleBg: Graphics;
  private readonly bubbleText: Text;
  private bubbleAutoHideSec = 0;
  private bubbleVisible = false;

  // Effect overlay (level_up, error, done — canvas-only states)
  private readonly effectText: Text;
  private effectTimerSec = 0;

  // Frame textures: [row][col]
  private frameTextures: Texture[][] = [];

  // Movement
  private path: TilePos[] = [];
  private pathIndex = 0;
  private moveProgress = 0; // 0..1 between current and next tile
  private currentTile: TilePos;

  // Wander timer
  private wanderTimer = 0;
  private _agentStatus: AgentStatus = 'idle';

  // Off-screen optimization
  private _isOnScreen = true;
  private _frameSkipCounter = 0;

  constructor(
    agentId: string,
    name: string,
    spriteTexture: Texture,
    palette: string,
    startTile: TilePos,
  ) {
    super();
    this.agentId = agentId;
    this.anim = new AnimationController();
    this.currentTile = { ...startTile };
    this.sortableChildren = true;

    // Extract frames from spritesheet texture
    this.frameTextures = this.extractFrames(spriteTexture, palette);

    // Character sprite
    this.charSprite = new Sprite(this.frameTextures[0][1]); // idle down
    this.charSprite.anchor.set(CHARACTER_ANCHOR_X, CHARACTER_ANCHOR_Y);
    this.charSprite.width = TILE_SIZE;
    this.charSprite.height = TILE_SIZE * 2;
    this.addChild(this.charSprite);

    // Name label (above character)
    this.nameLabel = new Text({ text: name, style: NAME_STYLE });
    this.nameLabel.anchor.set(0.5, 1);
    this.nameLabel.y = -TILE_SIZE * 2 - 2;
    this.addChild(this.nameLabel);

    // Status icon (above name)
    this.statusIcon = new Text({ text: '', style: STATUS_STYLE });
    this.statusIcon.anchor.set(0.5, 1);
    this.statusIcon.y = -TILE_SIZE * 2 - 14;
    this.addChild(this.statusIcon);

    // Speech bubble (hidden by default)
    this.bubbleContainer = new Container();
    this.bubbleContainer.visible = false;
    this.bubbleBg = new Graphics();
    this.bubbleText = new Text({ text: '', style: BUBBLE_STYLE });
    this.bubbleText.anchor.set(0.5, 0.5);
    this.bubbleContainer.addChild(this.bubbleBg);
    this.bubbleContainer.addChild(this.bubbleText);
    this.bubbleContainer.y = -TILE_SIZE * 2 - 28;
    this.addChild(this.bubbleContainer);

    // Effect text (hidden by default — for level_up / done / error)
    this.effectText = new Text({ text: '', style: EFFECT_STYLE });
    this.effectText.anchor.set(0.5, 1);
    this.effectText.y = -TILE_SIZE * 2 - 40;
    this.effectText.visible = false;
    this.addChild(this.effectText);

    // Position at starting tile (bottom-center of tile)
    this.x = startTile.col * TILE_SIZE + TILE_SIZE / 2;
    this.y = (startTile.row + 1) * TILE_SIZE;
    this.zIndex = this.y;

    // Initial wander delay
    this.wanderTimer = this.randomWanderDelay();
  }

  get agentStatus(): AgentStatus {
    return this._agentStatus;
  }

  /** Update agent status → switch animation state */
  setAgentStatus(status: AgentStatus): void {
    if (this._agentStatus === status) return;
    this._agentStatus = status;

    switch (status) {
      case 'working':
        this.anim.setState(CharacterState.TYPE);
        this.alpha = 1;
        break;
      case 'meeting':
        this.anim.setState(CharacterState.SIT);
        this.alpha = 1;
        break;
      case 'learning':
        this.anim.setState(CharacterState.READ);
        this.alpha = 1;
        break;
      case 'offline':
        this.anim.setState(CharacterState.IDLE);
        this.alpha = OFFLINE_ALPHA;
        break;
      case 'idle':
      default:
        this.anim.setState(CharacterState.IDLE);
        this.alpha = 1;
        break;
    }

    this.statusIcon.text = STATUS_ICONS[status] ?? '';
  }

  /** Move agent to a target tile via BFS pathfinding */
  moveTo(
    targetTile: TilePos,
    tileMap: TileType[][],
    blockedTiles: ReadonlySet<string>,
  ): void {
    const newPath = findPath(
      this.currentTile.col,
      this.currentTile.row,
      targetTile.col,
      targetTile.row,
      tileMap,
      blockedTiles,
    );
    if (newPath.length === 0) return;

    this.path = newPath;
    this.pathIndex = 0;
    this.moveProgress = 0;
    this.anim.setState(CharacterState.WALK);
  }

  /** Start wandering to a random walkable tile */
  wanderTo(walkableTiles: readonly TilePos[], tileMap: TileType[][], blockedTiles: ReadonlySet<string>): void {
    if (walkableTiles.length === 0) return;
    const target = walkableTiles[Math.floor(Math.random() * walkableTiles.length)];
    this.moveTo(target, tileMap, blockedTiles);
  }

  /** Set on-screen visibility flag for off-screen optimization */
  setOnScreen(onScreen: boolean): void {
    this._isOnScreen = onScreen;
  }

  /**
   * Show a speech bubble above the character.
   * @param text  - Bubble content (e.g. "...", "50%")
   * @param autoHideSec - Auto-dismiss after N seconds (0 = manual hide)
   */
  showSpeechBubble(text: string, autoHideSec = 0): void {
    this.bubbleText.text = text;
    this.redrawBubbleBg();
    this.bubbleContainer.visible = true;
    this.bubbleVisible = true;
    this.bubbleAutoHideSec = autoHideSec;
  }

  /** Hide the speech bubble immediately. */
  hideSpeechBubble(): void {
    this.bubbleContainer.visible = false;
    this.bubbleVisible = false;
    this.bubbleAutoHideSec = 0;
  }

  /**
   * Show a canvas-only effect (not persisted to DB).
   * - levelUp: star particle above head, auto-hide after 2s
   * - done:    checkmark, auto-hide after 2s
   * - error:   red exclamation, auto-hide after 3s
   */
  showEffect(type: CanvasEffect): void {
    switch (type) {
      case 'levelUp':
        this.effectText.text = '\u2b50'; // star
        this.effectTimerSec = EFFECT_DONE_DURATION_SEC;
        break;
      case 'done':
        this.effectText.text = '\u2705'; // check
        this.effectTimerSec = EFFECT_DONE_DURATION_SEC;
        break;
      case 'error':
        this.effectText.text = '\u2757'; // red exclamation
        this.effectTimerSec = EFFECT_ERROR_DURATION_SEC;
        break;
    }
    this.effectText.visible = true;
    this.effectText.alpha = 1;
  }

  /** Per-frame update — called from game loop ticker */
  tick(deltaSec: number, walkableTiles: readonly TilePos[], tileMap: TileType[][], blockedTiles: ReadonlySet<string>): void {
    // Off-screen optimization: position-only updates every 4 frames
    if (!this._isOnScreen) {
      this._frameSkipCounter++;
      if (this._frameSkipCounter % 4 !== 0) return;
    }

    // Movement along path
    if (this.path.length > 0 && this.pathIndex < this.path.length) {
      this.updateMovement(deltaSec);
    } else if (this._agentStatus === 'idle') {
      // Wander logic for idle agents
      this.wanderTimer -= deltaSec;
      if (this.wanderTimer <= 0) {
        this.wanderTo(walkableTiles, tileMap, blockedTiles);
        this.wanderTimer = this.randomWanderDelay();
      }
    }

    // Update animation frame
    const frame = this.anim.update(deltaSec);
    this.applyFrame(frame);

    // Speech bubble auto-hide countdown
    if (this.bubbleVisible && this.bubbleAutoHideSec > 0) {
      this.bubbleAutoHideSec -= deltaSec;
      if (this.bubbleAutoHideSec <= 0) {
        this.hideSpeechBubble();
      }
    }

    // Effect fade-out countdown
    if (this.effectText.visible) {
      this.effectTimerSec -= deltaSec;
      if (this.effectTimerSec <= 0) {
        this.effectText.visible = false;
      } else if (this.effectTimerSec < 0.5) {
        // Fade out in last 0.5s
        this.effectText.alpha = this.effectTimerSec / 0.5;
      }
    }

    // y-sort: update zIndex based on current y
    this.zIndex = this.y;
  }

  private updateMovement(deltaSec: number): void {
    const target = this.path[this.pathIndex];
    const targetX = target.col * TILE_SIZE + TILE_SIZE / 2;
    const targetY = (target.row + 1) * TILE_SIZE;

    // Determine direction
    const dx = targetX - this.x;
    const dy = targetY - this.y;
    if (Math.abs(dx) > Math.abs(dy)) {
      this.anim.setDirection(dx > 0 ? Direction.RIGHT : Direction.LEFT);
    } else {
      this.anim.setDirection(dy > 0 ? Direction.DOWN : Direction.UP);
    }

    // Move toward target
    const dist = Math.sqrt(dx * dx + dy * dy);
    const step = WALK_SPEED_PX_PER_SEC * deltaSec;

    if (step >= dist) {
      // Arrived at this path node
      this.x = targetX;
      this.y = targetY;
      this.currentTile = { ...target };
      this.pathIndex++;

      if (this.pathIndex >= this.path.length) {
        // Path complete
        this.path = [];
        this.pathIndex = 0;
        if (this._agentStatus === 'idle') {
          this.anim.setState(CharacterState.IDLE);
        }
      }
    } else {
      this.x += (dx / dist) * step;
      this.y += (dy / dist) * step;
    }

    // Mirror sprite for LEFT direction
    this.charSprite.scale.x = this.anim.direction === Direction.LEFT
      ? -Math.abs(this.charSprite.scale.x)
      : Math.abs(this.charSprite.scale.x);
  }

  private applyFrame(frame: AnimFrame): void {
    const row = frame.row;
    const col = frame.col;
    if (row < this.frameTextures.length && col < this.frameTextures[row].length) {
      this.charSprite.texture = this.frameTextures[row][col];
    }
  }

  /** Extract individual frame textures from the character spritesheet */
  private extractFrames(sourceTexture: Texture, palette: string): Texture[][] {
    const frames: Texture[][] = [];
    const color = paletteToColor(palette);

    for (let row = 0; row < CHAR_SHEET_ROWS; row++) {
      frames[row] = [];
      for (let col = 0; col < CHAR_SHEET_COLS; col++) {
        const rect = new Rectangle(
          col * CHAR_FRAME_W,
          row * CHAR_FRAME_H,
          CHAR_FRAME_W,
          CHAR_FRAME_H,
        );

        // Create sub-texture from source
        const frameTex = new Texture({
          source: sourceTexture.source,
          frame: rect,
        });

        frames[row][col] = frameTex;
      }
    }

    return frames;
  }

  private randomWanderDelay(): number {
    return WANDER_PAUSE_MIN_SEC + Math.random() * (WANDER_PAUSE_MAX_SEC - WANDER_PAUSE_MIN_SEC);
  }

  /** Redraw the rounded-rect background behind the bubble text. */
  private redrawBubbleBg(): void {
    const pad = 4;
    const w = this.bubbleText.width + pad * 2;
    const h = this.bubbleText.height + pad * 2;

    this.bubbleBg.clear();
    this.bubbleBg.roundRect(-w / 2, -h / 2, w, h, 3);
    this.bubbleBg.fill({ color: 0xffffff, alpha: 0.9 });
    this.bubbleBg.stroke({ color: 0xcccccc, width: 1 });
  }

  /** Clean up textures on removal */
  override destroy(options?: boolean | { children?: boolean; texture?: boolean; textureSource?: boolean }): void {
    // Don't destroy source textures — they're shared
    super.destroy(options);
  }
}
