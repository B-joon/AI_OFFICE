/**
 * Build the visual tilemap + furniture placement from office-layout.json data.
 * Renders floor tiles, wall tiles, desk+PC combos, and decorative furniture
 * into the appropriate scene layers.
 */

import { Sprite, Texture } from 'pixi.js';
import type { OfficeLayout } from '@shared/types';
import type { SceneLayers } from './SceneManager';
import type { LoadedAssets } from './AssetLoader';
import { TILE_SIZE } from './constants';
import { TileType } from './pathfinding';

/**
 * Build a 2D tile type array from the office layout for pathfinding.
 */
export function buildTileTypeMap(layout: OfficeLayout): TileType[][] {
  const { gridSize, walls, desks, furniture } = layout;
  const map: TileType[][] = [];

  // Initialize all as floor
  for (let r = 0; r < gridSize.height; r++) {
    map[r] = [];
    for (let c = 0; c < gridSize.width; c++) {
      map[r][c] = TileType.FLOOR;
    }
  }

  // Mark walls
  for (const w of walls) {
    for (let r = w.y; r < w.y + w.height && r < gridSize.height; r++) {
      for (let c = w.x; c < w.x + w.width && c < gridSize.width; c++) {
        map[r][c] = TileType.WALL;
      }
    }
  }

  // Mark meeting rooms as carpet
  for (const room of layout.meetingRooms) {
    for (let r = room.position.y; r < room.position.y + room.size.height; r++) {
      for (let c = room.position.x; c < room.position.x + room.size.width; c++) {
        if (r >= 0 && r < gridSize.height && c >= 0 && c < gridSize.width) {
          if (map[r][c] !== TileType.WALL) {
            map[r][c] = TileType.CARPET;
          }
        }
      }
    }
  }

  return map;
}

/**
 * Build a set of blocked tiles (occupied by desks/furniture, not walkable).
 */
export function buildBlockedTiles(layout: OfficeLayout): Set<string> {
  const blocked = new Set<string>();

  // Desks occupy their tile + the tile behind (for the chair)
  for (const desk of layout.desks) {
    blocked.add(`${desk.position.x},${desk.position.y}`);
    // Desk front takes 3 wide × 2 tall footprint
    for (let dx = 0; dx < 3; dx++) {
      for (let dy = 0; dy < 2; dy++) {
        blocked.add(`${desk.position.x + dx},${desk.position.y + dy}`);
      }
    }
  }

  // Static furniture
  for (const item of layout.furniture) {
    blocked.add(`${item.position.x},${item.position.y}`);
  }

  return blocked;
}

/**
 * Render floor tiles into the floor layer.
 */
export function renderFloorTiles(
  layers: SceneLayers,
  layout: OfficeLayout,
  assets: LoadedAssets,
): void {
  const { gridSize } = layout;
  const floorTex = assets.floors.get('floor_0') ?? Texture.EMPTY;
  const carpetTex = assets.floors.get('floor_3') ?? floorTex;
  const tileMap = buildTileTypeMap(layout);

  for (let r = 0; r < gridSize.height; r++) {
    for (let c = 0; c < gridSize.width; c++) {
      const tileType = tileMap[r][c];
      if (tileType === TileType.WALL || tileType === TileType.VOID) continue;

      const tex = tileType === TileType.CARPET ? carpetTex : floorTex;
      const sprite = new Sprite(tex);
      sprite.x = c * TILE_SIZE;
      sprite.y = r * TILE_SIZE;
      sprite.width = TILE_SIZE;
      sprite.height = TILE_SIZE;
      layers.floor.addChild(sprite);
    }
  }
}

/**
 * Render wall tiles into the wall layer.
 */
export function renderWallTiles(
  layers: SceneLayers,
  layout: OfficeLayout,
  assets: LoadedAssets,
): void {
  const wallTex = assets.walls.get('wall_0') ?? Texture.EMPTY;

  for (const w of layout.walls) {
    for (let r = w.y; r < w.y + w.height; r++) {
      for (let c = w.x; c < w.x + w.width; c++) {
        const sprite = new Sprite(wallTex);
        sprite.x = c * TILE_SIZE;
        sprite.y = r * TILE_SIZE;
        sprite.width = TILE_SIZE;
        sprite.height = TILE_SIZE;
        layers.wall.addChild(sprite);
      }
    }
  }
}

/**
 * Render desks with PCs into the furniture layer.
 */
export function renderDesks(
  layers: SceneLayers,
  layout: OfficeLayout,
  assets: LoadedAssets,
): void {
  const deskTex = assets.furniture.get('DESK_FRONT') ?? Texture.EMPTY;
  const pcTex = assets.furniture.get('PC_FRONT_OFF') ?? Texture.EMPTY;

  for (const desk of layout.desks) {
    // Desk sprite
    const deskSprite = new Sprite(deskTex);
    deskSprite.x = desk.position.x * TILE_SIZE;
    deskSprite.y = desk.position.y * TILE_SIZE;
    // DESK_FRONT is 48×32 → 3 tiles × 2 tiles
    deskSprite.width = TILE_SIZE * 3;
    deskSprite.height = TILE_SIZE * 2;
    layers.furniture.addChild(deskSprite);

    // PC on desk (centered on desk, 1 tile wide)
    const pcSprite = new Sprite(pcTex);
    pcSprite.x = (desk.position.x + 1) * TILE_SIZE;
    pcSprite.y = desk.position.y * TILE_SIZE - TILE_SIZE; // PC sits on top of desk
    pcSprite.width = TILE_SIZE;
    pcSprite.height = TILE_SIZE * 2;
    layers.furniture.addChild(pcSprite);
  }
}

/**
 * Render decorative furniture items into the furniture layer.
 */
export function renderFurniture(
  layers: SceneLayers,
  layout: OfficeLayout,
  assets: LoadedAssets,
): void {
  for (const item of layout.furniture) {
    // Try the main texture (e.g., LARGE_PLANT → "LARGE_PLANT")
    const tex = assets.furniture.get(item.type) ?? Texture.EMPTY;
    if (tex === Texture.EMPTY) continue;

    const sprite = new Sprite(tex);
    sprite.x = item.position.x * TILE_SIZE;
    sprite.y = item.position.y * TILE_SIZE;
    // Use natural texture size scaled to tile grid
    sprite.width = tex.width;
    sprite.height = tex.height;
    layers.furniture.addChild(sprite);
  }
}

/**
 * Build the entire office scene: floor, walls, desks, furniture.
 */
export function buildOfficeScene(
  layers: SceneLayers,
  layout: OfficeLayout,
  assets: LoadedAssets,
): void {
  renderFloorTiles(layers, layout, assets);
  renderWallTiles(layers, layout, assets);
  renderDesks(layers, layout, assets);
  renderFurniture(layers, layout, assets);
}
