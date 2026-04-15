/**
 * AnimationController — manages frame-based animation for AgentSprite.
 * Handles idle/walk/type/read/sit states with configurable frame durations.
 */

import {
  CharacterState,
  Direction,
  WALK_SEQUENCE,
  IDLE_FRAME,
  TYPE_FRAMES,
  READ_FRAMES,
  WALK_FRAME_DURATION_SEC,
  TYPE_FRAME_DURATION_SEC,
  CHAR_SHEET_COLS,
} from './constants';

export interface AnimFrame {
  row: number; // direction row in spritesheet
  col: number; // frame column in spritesheet
}

export class AnimationController {
  private _state: CharacterState = CharacterState.IDLE;
  private _direction: Direction = Direction.DOWN;
  private _elapsed = 0;
  private _frameIndex = 0;

  get state(): CharacterState {
    return this._state;
  }

  get direction(): Direction {
    return this._direction;
  }

  setState(state: CharacterState): void {
    if (this._state === state) return;
    this._state = state;
    this._elapsed = 0;
    this._frameIndex = 0;
  }

  setDirection(dir: Direction): void {
    this._direction = dir;
  }

  /** Advance animation time. Returns current frame to display. */
  update(deltaSec: number): AnimFrame {
    this._elapsed += deltaSec;

    switch (this._state) {
      case CharacterState.WALK:
        return this.updateLoop(WALK_SEQUENCE as unknown as readonly number[], WALK_FRAME_DURATION_SEC);
      case CharacterState.TYPE:
        return this.updateLoop(TYPE_FRAMES as unknown as readonly number[], TYPE_FRAME_DURATION_SEC);
      case CharacterState.READ:
        return this.updateLoop(READ_FRAMES as unknown as readonly number[], TYPE_FRAME_DURATION_SEC);
      case CharacterState.SIT:
        return { row: this.dirRow(), col: IDLE_FRAME };
      case CharacterState.IDLE:
      default:
        return { row: this.dirRow(), col: IDLE_FRAME };
    }
  }

  private updateLoop(frames: readonly number[], frameDuration: number): AnimFrame {
    while (this._elapsed >= frameDuration) {
      this._elapsed -= frameDuration;
      this._frameIndex = (this._frameIndex + 1) % frames.length;
    }
    return { row: this.dirRow(), col: frames[this._frameIndex] };
  }

  /** Map Direction enum to spritesheet row (LEFT mirrors RIGHT). */
  private dirRow(): number {
    if (this._direction === Direction.LEFT) return Direction.RIGHT;
    return this._direction;
  }
}
