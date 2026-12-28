import type { Box2 } from 'brought/core';
import tuningJson from '../data/tuning.json' with { type: 'json' };
import zonesJson from '../data/zones.json' with { type: 'json' };
import {
  tuningSchema,
  zonesSchema,
  type GameTuning,
  type ZoneChest,
  type ZoneDef,
  type ZoneId,
  type ZoneInteractable,
  type ZonePortal,
} from '../data/schemas.ts';

export const DEFAULT_TUNING: GameTuning = Object.freeze(tuningSchema.parse(tuningJson));

const parsedZones = zonesSchema.parse(zonesJson);

export const ZONE_DEFS: Readonly<Record<ZoneId, ZoneDef>> = Object.freeze(
  parsedZones.zones.reduce<Record<ZoneId, ZoneDef>>(
    (acc, zone) => {
      acc[zone.id] = zone;
      return acc;
    },
    {} as Record<ZoneId, ZoneDef>,
  ),
);

export const ALL_ZONE_IDS: readonly ZoneId[] = Object.freeze([
  'village',
  'woods',
  'crypt',
  'sanctum',
]);

export interface ZoneCollisionFlags {
  readonly cryptGateUnlocked: boolean;
  readonly bossDefeated: boolean;
}

const SOLID_BASE_TILES = new Set(['#', 'T', 'W']);

export function isTileSolid(tileChar: string, flags: ZoneCollisionFlags): boolean {
  if (SOLID_BASE_TILES.has(tileChar)) {
    return true;
  }
  if (tileChar === 'G') {
    return !flags.cryptGateUnlocked;
  }
  if (tileChar === 'P') {
    return !flags.bossDefeated;
  }
  return false;
}

/**
 * Merges horizontal runs of solid tiles into immutable `Box2` wall colliders
 * for crisp `Collide2.moveCircle` / `Collide2.sweepCircle` queries without
 * internal vertical seam snags.
 */
function buildMergedWallBoxes(
  zone: ZoneDef,
  tileSize: number,
  flags: ZoneCollisionFlags,
): readonly Box2.Box2[] {
  const rowBoxes: Box2.Box2[] = [];
  for (let row = 0; row < zone.grid.length; row++) {
    const line = zone.grid[row]!;
    let col = 0;
    while (col < line.length) {
      if (!isTileSolid(line[col]!, flags)) {
        col++;
        continue;
      }
      const startCol = col;
      while (col < line.length && isTileSolid(line[col]!, flags)) {
        col++;
      }
      rowBoxes.push({
        minX: startCol * tileSize,
        minY: row * tileSize,
        maxX: col * tileSize,
        maxY: (row + 1) * tileSize,
      });
    }
  }

  // Merge vertically contiguous strips with identical X spans
  const merged: Box2.Box2[] = [];
  for (const box of rowBoxes) {
    let didMerge = false;
    for (let i = merged.length - 1; i >= 0; i--) {
      const prev = merged[i]!;
      if (prev.minX === box.minX && prev.maxX === box.maxX && prev.maxY === box.minY) {
        merged[i] = {
          minX: prev.minX,
          minY: prev.minY,
          maxX: prev.maxX,
          maxY: box.maxY,
        };
        didMerge = true;
        break;
      }
    }
    if (!didMerge) {
      merged.push(box);
    }
  }

  // Add outer boundary safety rim outside map edges (prevents leaving open portals except via portal rects)
  const worldW = (zone.grid[0]?.length ?? 30) * tileSize;
  const worldH = zone.grid.length * tileSize;
  const pad = tileSize;
  merged.push(
    { minX: -pad, minY: -pad, maxX: worldW + pad, maxY: -2 },
    { minX: -pad, minY: worldH + 2, maxX: worldW + pad, maxY: worldH + pad },
    { minX: -pad, minY: -pad, maxX: -2, maxY: worldH + pad },
    { minX: worldW + 2, minY: -pad, maxX: worldW + pad, maxY: worldH + pad },
  );

  return Object.freeze(merged.map((b) => Object.freeze(b)));
}

// Precompute the 4 immutable flag-combination wall tables per zone once at module load
// (zero runtime mutation, deterministic, zero allocations during ticks).
interface ZoneWallVariants {
  readonly lockedAlive: readonly Box2.Box2[];
  readonly unlockedAlive: readonly Box2.Box2[];
  readonly lockedDefeated: readonly Box2.Box2[];
  readonly unlockedDefeated: readonly Box2.Box2[];
}

const PRECOMPUTED_WALLS: Readonly<Record<ZoneId, ZoneWallVariants>> = Object.freeze(
  ALL_ZONE_IDS.reduce<Record<ZoneId, ZoneWallVariants>>(
    (acc, id) => {
      const zone = ZONE_DEFS[id];
      const ts = DEFAULT_TUNING.tileSize;
      acc[id] = Object.freeze({
        lockedAlive: buildMergedWallBoxes(zone, ts, {
          cryptGateUnlocked: false,
          bossDefeated: false,
        }),
        unlockedAlive: buildMergedWallBoxes(zone, ts, {
          cryptGateUnlocked: true,
          bossDefeated: false,
        }),
        lockedDefeated: buildMergedWallBoxes(zone, ts, {
          cryptGateUnlocked: false,
          bossDefeated: true,
        }),
        unlockedDefeated: buildMergedWallBoxes(zone, ts, {
          cryptGateUnlocked: true,
          bossDefeated: true,
        }),
      });
      return acc;
    },
    {} as Record<ZoneId, ZoneWallVariants>,
  ),
);

export function getZoneDef(zoneId: ZoneId): ZoneDef {
  return ZONE_DEFS[zoneId];
}

export function getZoneWalls(
  zoneId: ZoneId,
  flags: ZoneCollisionFlags,
): readonly Box2.Box2[] {
  const variants = PRECOMPUTED_WALLS[zoneId];
  if (flags.cryptGateUnlocked) {
    return flags.bossDefeated ? variants.unlockedDefeated : variants.unlockedAlive;
  }
  return flags.bossDefeated ? variants.lockedDefeated : variants.lockedAlive;
}

export function getZoneEntryPoint(zoneId: ZoneId, entryName: string): { readonly x: number; readonly y: number } {
  const zone = ZONE_DEFS[zoneId];
  return zone.entries[entryName] ?? zone.playerSpawn;
}

export function isPointInRect(
  x: number,
  y: number,
  rect: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number },
): boolean {
  return x >= rect.minX && x <= rect.maxX && y >= rect.minY && y <= rect.maxY;
}

export function findTriggeredPortal(
  zoneId: ZoneId,
  x: number,
  y: number,
  cryptGateUnlocked: boolean,
  bossDefeated: boolean,
): ZonePortal | null {
  const zone = ZONE_DEFS[zoneId];
  for (const portal of zone.portals) {
    if (portal.requiresCryptGate && !cryptGateUnlocked) {
      continue;
    }
    if (zoneId === 'sanctum' && !bossDefeated) {
      continue;
    }
    if (isPointInRect(x, y, portal.rect)) {
      return portal;
    }
  }
  return null;
}

export function getTileAtPixel(zoneId: ZoneId, x: number, y: number, tileSize = DEFAULT_TUNING.tileSize): string | null {
  const zone = ZONE_DEFS[zoneId];
  const col = Math.floor(x / tileSize);
  const row = Math.floor(y / tileSize);
  if (row < 0 || row >= zone.grid.length) return null;
  const line = zone.grid[row]!;
  if (col < 0 || col >= line.length) return null;
  return line[col]!;
}

export function findNearbyInteractable(
  zoneId: ZoneId,
  x: number,
  y: number,
  radius: number,
  cryptGateUnlocked: boolean,
): ZoneInteractable | null {
  const zone = ZONE_DEFS[zoneId];
  const radiusSq = radius * radius;
  let best: ZoneInteractable | null = null;
  let bestDistSq = radiusSq;
  for (const item of zone.interactables) {
    if (item.kind === 'crypt_gate' && cryptGateUnlocked) {
      continue;
    }
    const dx = item.x - x;
    const dy = item.y - y;
    const dSq = dx * dx + dy * dy;
    if (dSq <= bestDistSq) {
      bestDistSq = dSq;
      best = item;
    }
  }
  return best;
}

export function findNearbyClosedChest(
  zoneId: ZoneId,
  x: number,
  y: number,
  radius: number,
  openedChests: readonly string[],
): ZoneChest | null {
  const zone = ZONE_DEFS[zoneId];
  const radiusSq = radius * radius;
  let best: ZoneChest | null = null;
  let bestDistSq = radiusSq;
  for (const chest of zone.chests) {
    if (openedChests.includes(chest.id)) {
      continue;
    }
    const dx = chest.x - x;
    const dy = chest.y - y;
    const dSq = dx * dx + dy * dy;
    if (dSq <= bestDistSq) {
      bestDistSq = dSq;
      best = chest;
    }
  }
  return best;
}
