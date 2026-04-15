/**
 * Asset loading pipeline for PixiJS 8.
 * Loads character sprites, floor tiles, wall tiles, and furniture textures.
 * Retries up to 3 times on failure.
 */

import { Assets, Texture } from 'pixi.js';

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;

export interface LoadedAssets {
  characters: Map<string, Texture>;
  floors: Map<string, Texture>;
  walls: Map<string, Texture>;
  furniture: Map<string, Texture>;
}

/** Character sprite count (char_0.png through char_5.png) */
const CHARACTER_COUNT = 6;
/** Floor tile count (floor_0.png through floor_8.png) */
const FLOOR_COUNT = 9;
/** Wall tile count */
const WALL_COUNT = 1;

/** Furniture assets to load — type → list of image files */
const FURNITURE_ASSETS: Record<string, string[]> = {
  DESK: ['DESK_FRONT.png', 'DESK_SIDE.png'],
  PC: ['PC_FRONT_OFF.png', 'PC_FRONT_ON_1.png', 'PC_FRONT_ON_2.png', 'PC_FRONT_ON_3.png', 'PC_BACK.png', 'PC_SIDE.png'],
  LARGE_PLANT: ['LARGE_PLANT.png'],
  BOOKSHELF: ['BOOKSHELF.png'],
  WHITEBOARD: ['WHITEBOARD.png'],
  COFFEE: ['COFFEE.png'],
  BIN: ['BIN.png'],
  CACTUS: ['CACTUS.png'],
  CLOCK: ['CLOCK.png'],
  PLANT: ['PLANT.png'],
  PLANT_2: ['PLANT_2.png'],
  CUSHIONED_CHAIR: ['CUSHIONED_CHAIR_FRONT.png', 'CUSHIONED_CHAIR_BACK.png', 'CUSHIONED_CHAIR_SIDE.png'],
  WOODEN_CHAIR: ['WOODEN_CHAIR_FRONT.png', 'WOODEN_CHAIR_BACK.png', 'WOODEN_CHAIR_SIDE.png'],
  SOFA: ['SOFA_FRONT.png', 'SOFA_BACK.png', 'SOFA_SIDE.png'],
  COFFEE_TABLE: ['COFFEE_TABLE.png'],
  SMALL_TABLE: ['SMALL_TABLE_FRONT.png', 'SMALL_TABLE_SIDE.png'],
  CUSHIONED_BENCH: ['CUSHIONED_BENCH.png'],
  WOODEN_BENCH: ['WOODEN_BENCH.png'],
  DOUBLE_BOOKSHELF: ['DOUBLE_BOOKSHELF.png'],
  HANGING_PLANT: ['HANGING_PLANT.png'],
  LARGE_PAINTING: ['LARGE_PAINTING.png'],
  SMALL_PAINTING: ['SMALL_PAINTING.png'],
  SMALL_PAINTING_2: ['SMALL_PAINTING_2.png'],
  POT: ['POT.png'],
  TABLE_FRONT: ['TABLE_FRONT.png'],
};

async function loadWithRetry<T>(
  loader: () => Promise<T>,
  retries = MAX_RETRIES,
): Promise<T> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await loader();
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * attempt));
    }
  }
  throw new Error('Unreachable');
}

export async function loadAllAssets(
  onProgress?: (loaded: number, total: number) => void,
): Promise<LoadedAssets> {
  const characters = new Map<string, Texture>();
  const floors = new Map<string, Texture>();
  const walls = new Map<string, Texture>();
  const furniture = new Map<string, Texture>();

  // Build bundle manifest
  const bundles: Array<{ alias: string; src: string }> = [];

  for (let i = 0; i < CHARACTER_COUNT; i++) {
    bundles.push({ alias: `char_${i}`, src: `/assets/characters/char_${i}.png` });
  }
  for (let i = 0; i < FLOOR_COUNT; i++) {
    bundles.push({ alias: `floor_${i}`, src: `/assets/floors/floor_${i}.png` });
  }
  for (let i = 0; i < WALL_COUNT; i++) {
    bundles.push({ alias: `wall_${i}`, src: `/assets/walls/wall_${i}.png` });
  }
  for (const [type, files] of Object.entries(FURNITURE_ASSETS)) {
    for (const file of files) {
      const name = file.replace('.png', '');
      bundles.push({ alias: `furn_${name}`, src: `/assets/furniture/${type}/${file}` });
    }
  }

  const total = bundles.length;
  let loaded = 0;

  // Load each asset with retry
  for (const { alias, src } of bundles) {
    const texture = await loadWithRetry(() => Assets.load<Texture>(src));
    loaded++;
    onProgress?.(loaded, total);

    if (alias.startsWith('char_')) {
      characters.set(alias, texture);
    } else if (alias.startsWith('floor_')) {
      floors.set(alias, texture);
    } else if (alias.startsWith('wall_')) {
      walls.set(alias, texture);
    } else if (alias.startsWith('furn_')) {
      furniture.set(alias.replace('furn_', ''), texture);
    }
  }

  return { characters, floors, walls, furniture };
}
