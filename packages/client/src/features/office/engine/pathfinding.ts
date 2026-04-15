/**
 * BFS pathfinding on a 4-connected tile grid.
 * Ported from pixel-agents-main tileMap.ts.
 */

export enum TileType {
  VOID = 0,
  FLOOR = 1,
  WALL = 2,
  CARPET = 3,
  DOORWAY = 4,
}

export interface TilePos {
  col: number;
  row: number;
}

/** Check if a tile is walkable (floor/carpet/doorway and not blocked) */
export function isWalkable(
  col: number,
  row: number,
  tileMap: TileType[][],
  blockedTiles: ReadonlySet<string>,
): boolean {
  const rows = tileMap.length;
  const cols = rows > 0 ? tileMap[0].length : 0;
  if (row < 0 || row >= rows || col < 0 || col >= cols) return false;
  const t = tileMap[row][col];
  if (t === TileType.WALL || t === TileType.VOID) return false;
  if (blockedTiles.has(`${col},${row}`)) return false;
  return true;
}

/** Get all walkable tile positions for wandering */
export function getWalkableTiles(
  tileMap: TileType[][],
  blockedTiles: ReadonlySet<string>,
): TilePos[] {
  const rows = tileMap.length;
  const cols = rows > 0 ? tileMap[0].length : 0;
  const tiles: TilePos[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (isWalkable(c, r, tileMap, blockedTiles)) {
        tiles.push({ col: c, row: r });
      }
    }
  }
  return tiles;
}

const DIRS = [
  { dc: 0, dr: -1 }, // up
  { dc: 0, dr: 1 },  // down
  { dc: -1, dr: 0 }, // left
  { dc: 1, dr: 0 },  // right
] as const;

/**
 * BFS pathfinding. Returns path excluding start, including end.
 * Returns empty array if no path found or start === end.
 */
export function findPath(
  startCol: number,
  startRow: number,
  endCol: number,
  endRow: number,
  tileMap: TileType[][],
  blockedTiles: ReadonlySet<string>,
): TilePos[] {
  if (startCol === endCol && startRow === endRow) return [];

  const key = (c: number, r: number) => `${c},${r}`;
  const startKey = key(startCol, startRow);
  const endKey = key(endCol, endRow);

  if (!isWalkable(endCol, endRow, tileMap, blockedTiles)) return [];

  const visited = new Set<string>([startKey]);
  const parent = new Map<string, string>();
  const queue: TilePos[] = [{ col: startCol, row: startRow }];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currKey = key(curr.col, curr.row);

    if (currKey === endKey) {
      const path: TilePos[] = [];
      let k = endKey;
      while (k !== startKey) {
        const [c, r] = k.split(',').map(Number);
        path.unshift({ col: c, row: r });
        k = parent.get(k)!;
      }
      return path;
    }

    for (const d of DIRS) {
      const nc = curr.col + d.dc;
      const nr = curr.row + d.dr;
      const nk = key(nc, nr);

      if (visited.has(nk)) continue;
      if (!isWalkable(nc, nr, tileMap, blockedTiles)) continue;

      visited.add(nk);
      parent.set(nk, currKey);
      queue.push({ col: nc, row: nr });
    }
  }

  return [];
}
