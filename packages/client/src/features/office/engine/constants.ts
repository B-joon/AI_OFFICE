/**
 * Office engine constants — animation timing, rendering, character behavior.
 * Ported from pixel-agents-main constants.ts, adapted for PixiJS 8.
 */

// ── Grid & Layout ─────────────────────────────────────────────
export const TILE_SIZE = 32; // Doubled from 16px for better rendering at modern resolutions
export const CHAR_FRAME_W = 16;
export const CHAR_FRAME_H = 32;
export const CHAR_SHEET_COLS = 7; // frames per direction row
export const CHAR_SHEET_ROWS = 3; // DOWN=0, UP=1, RIGHT=2

// ── Character Animation ──────────────────────────────────────
export const WALK_SPEED_PX_PER_SEC = 96; // 48 * 2 (scaled for 32px tiles)
export const WALK_FRAME_DURATION_SEC = 0.15;
export const TYPE_FRAME_DURATION_SEC = 0.3;
export const WANDER_PAUSE_MIN_SEC = 2.0;
export const WANDER_PAUSE_MAX_SEC = 20.0;
export const WANDER_MOVES_BEFORE_REST_MIN = 3;
export const WANDER_MOVES_BEFORE_REST_MAX = 6;
export const SEAT_REST_MIN_SEC = 120.0;
export const SEAT_REST_MAX_SEC = 240.0;

// ── Character State ──────────────────────────────────────────
export enum CharacterState {
  IDLE = 'idle',
  WALK = 'walk',
  TYPE = 'type',
  READ = 'read',
  SIT = 'sit',
}

// ── Direction ────────────────────────────────────────────────
export enum Direction {
  DOWN = 0,
  UP = 1,
  RIGHT = 2,
  LEFT = 3, // Mirrored from RIGHT
}

// ── Sprite Frame Layout (within character PNG) ───────────────
// Each char_N.png is 112×96: 7 cols × 3 rows of 16×32 frames
// Per direction row: [walk0, walk1/idle, walk2, type0, type1, read0, read1]
export const WALK_FRAMES = [0, 1, 2] as const; // Unique walk frames
export const WALK_SEQUENCE = [0, 1, 2, 1] as const; // Animation play order
export const IDLE_FRAME = 1; // Center standing pose
export const TYPE_FRAMES = [3, 4] as const;
export const READ_FRAMES = [5, 6] as const;

// ── Rendering ────────────────────────────────────────────────
export const TARGET_FPS = 30;
export const CHARACTER_ANCHOR_X = 0.5;
export const CHARACTER_ANCHOR_Y = 1.0; // Bottom-center
export const CHARACTER_SITTING_OFFSET_PX = 6;
export const OFFLINE_ALPHA = 0.4;
export const TEXTURE_GC_MAX_IDLE = 60; // seconds

// ── Furniture Animation ──────────────────────────────────────
export const FURNITURE_ANIM_INTERVAL_SEC = 0.2;

// ── Scene Layers (z-order) ──────────────────────────────────
export enum SceneLayer {
  FLOOR = 0,
  WALL = 1,
  FURNITURE = 2,
  CHARACTER = 3,
  EFFECT = 4,
  UI = 5,
}

// ── Palette / Colorize ──────────────────────────────────────
export const PALETTE_COUNT = 6;
export const HUE_SHIFT_MIN_DEG = 45;
export const HUE_SHIFT_RANGE_DEG = 271;
