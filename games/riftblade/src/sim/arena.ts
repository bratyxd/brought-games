import { createSpatialHash3D, type SpatialHash3D } from 'brought/core';
import type { ZoneId } from './tuning.ts';

export interface ArenaZoneSpec {
  readonly id: ZoneId;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly centerX: number;
  readonly centerZ: number;
}

export interface ArenaBridgeSpec {
  readonly fromZone: ZoneId;
  readonly toZone: ZoneId;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface ArenaConfig {
  readonly zones: readonly ArenaZoneSpec[];
  readonly bridges: readonly ArenaBridgeSpec[];
}

export interface OpenGatesState {
  readonly causewayOpen: boolean;
  readonly cloisterOpen: boolean;
}

export interface PillarObstacle {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface WalkableRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface ResolvedPosition2D {
  readonly x: number;
  readonly z: number;
  readonly hitWall: boolean;
  readonly hitPillar: boolean;
}

export const ZONE_ORDER: readonly ZoneId[] = ['causeway', 'cloister', 'sanctum'] as const;

export function zoneRank(zone: ZoneId): number {
  if (zone === 'causeway') return 0;
  if (zone === 'cloister') return 1;
  return 2;
}

/**
 * Returns the canonical zone containing `(x, z)`.
 * Bridges resolve toward the zone whose threshold is closer so zone-entry
 * triggers stay hysteresis-clean and deterministic.
 */
export function resolveZoneAt(x: number, z: number, arena: ArenaConfig, fallback: ZoneId = 'causeway'): ZoneId {
  for (let i = 0; i < arena.zones.length; i++) {
    const zone = arena.zones[i]!;
    if (x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ) {
      return zone.id;
    }
  }
  // Inside a bridge or slightly beyond edge: resolve by nearest zone Z center.
  let best: ZoneId = fallback;
  let bestDist = Number.MAX_VALUE;
  for (let i = 0; i < arena.zones.length; i++) {
    const zone = arena.zones[i]!;
    const dz = Math.abs(z - zone.centerZ);
    if (dz < bestDist) {
      bestDist = dz;
      best = zone.id;
    }
  }
  return best;
}

/**
 * Builds the connected union of walkable XZ rectangles shrunk by `radius` on
 * solid outer walls while preserving seamless overlapping seams across open
 * bridges and strictly blocking closed `ZoneGate`s.
 */
export function buildWalkableRects(
  arena: ArenaConfig,
  radius: number,
  gates: OpenGatesState,
): readonly WalkableRect[] {
  const r = Math.max(0, radius);
  const causeway = arena.zones[0];
  const cloister = arena.zones[1];
  const sanctum = arena.zones[2];
  const bridge01 = arena.bridges[0];
  const bridge12 = arena.bridges[1];

  const rects: WalkableRect[] = [];

  if (causeway !== undefined) {
    rects.push({
      minX: causeway.minX + r,
      maxX: causeway.maxX - r,
      minZ: causeway.minZ + r,
      maxZ: causeway.maxZ - r,
    });
  }

  if (gates.causewayOpen && bridge01 !== undefined && cloister !== undefined) {
    rects.push({
      minX: bridge01.minX + r,
      maxX: bridge01.maxX - r,
      minZ: bridge01.minZ - r,
      maxZ: bridge01.maxZ + r,
    });
    rects.push({
      minX: cloister.minX + r,
      maxX: cloister.maxX - r,
      minZ: cloister.minZ + r,
      maxZ: cloister.maxZ - r,
    });

    if (gates.cloisterOpen && bridge12 !== undefined && sanctum !== undefined) {
      rects.push({
        minX: bridge12.minX + r,
        maxX: bridge12.maxX - r,
        minZ: bridge12.minZ - r,
        maxZ: bridge12.maxZ + r,
      });
      rects.push({
        minX: sanctum.minX + r,
        maxX: sanctum.maxX - r,
        minZ: sanctum.minZ + r,
        maxZ: sanctum.maxZ - r,
      });
    }
  }

  return rects;
}

/**
 * Projects `(x, z)` onto the nearest point inside the unlocked walkable arena
 * union. Smoothly slides along courtyard walls, bridge railings, and closed
 * arch gates without corner snagging or tunneling.
 */
export function clampToWalkableArena(
  x: number,
  z: number,
  radius: number,
  arena: ArenaConfig,
  gates: OpenGatesState,
): { readonly x: number; readonly z: number; readonly clamped: boolean } {
  const rects = buildWalkableRects(arena, radius, gates);
  if (rects.length === 0) {
    return { x, z, clamped: false };
  }

  let bestX = x;
  let bestZ = z;
  let bestDistSq = Number.MAX_VALUE;

  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i]!;
    const cx = Math.max(rect.minX, Math.min(rect.maxX, x));
    const cz = Math.max(rect.minZ, Math.min(rect.maxZ, z));
    const dx = x - cx;
    const dz = z - cz;
    const distSq = dx * dx + dz * dz;
    if (distSq === 0) {
      return { x, z, clamped: false };
    }
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestX = cx;
      bestZ = cz;
    }
  }

  return { x: bestX, z: bestZ, clamped: true };
}

/**
 * Returns `true` when `(x, z)` with `radius` lies strictly inside the unlocked
 * walkable arena union.
 */
export function isPointInWalkableArena(
  x: number,
  z: number,
  radius: number,
  arena: ArenaConfig,
  gates: OpenGatesState,
): boolean {
  const rects = buildWalkableRects(arena, radius, gates);
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i]!;
    if (x >= rect.minX && x <= rect.maxX && z >= rect.minZ && z <= rect.maxZ) {
      return true;
    }
  }
  return false;
}

/**
 * Builds an ephemeral, deterministic `SpatialHash3D` indexing pillar obstacles
 * by ascending index for O(1) broadphase queries.
 */
export function buildPillarSpatialHash(
  pillars: readonly PillarObstacle[],
  cellSize: number = 4,
): SpatialHash3D<number> {
  const hash = createSpatialHash3D<number>(cellSize);
  for (let i = 0; i < pillars.length; i++) {
    const pillar = pillars[i]!;
    hash.insertPoint(i, pillar.x, 0, pillar.z, pillar.radius);
  }
  return hash;
}

/**
 * Resolves smooth circular slide collision against arena walls, closed gates,
 * and nearby cover pillars queried deterministically via `SpatialHash3D`.
 */
export function resolveArenaMovement(
  x: number,
  z: number,
  radius: number,
  arena: ArenaConfig,
  gates: OpenGatesState,
  pillars: readonly PillarObstacle[],
  pillarHash: SpatialHash3D<number>,
): ResolvedPosition2D {
  const initialClamp = clampToWalkableArena(x, z, radius, arena, gates);
  let rx = initialClamp.x;
  let rz = initialClamp.z;
  let hitWall = initialClamp.clamped;
  let hitPillar = false;

  // Query broadphase once with generous padding for nearby cover pillars.
  const candidates = pillarHash.queryRadius({ x: rx, y: 0, z: rz }, radius + 2.0);
  if (candidates.length > 0) {
    // Two deterministic relaxation passes cleanly resolve multi-pillar corners.
    for (let pass = 0; pass < 2; pass++) {
      for (let c = 0; c < candidates.length; c++) {
        const pillar = pillars[candidates[c]!]!;
        const dx = rx - pillar.x;
        const dz = rz - pillar.z;
        const minDist = radius + pillar.radius;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          hitPillar = true;
          const dist = Math.sqrt(distSq);
          if (dist > 1e-6) {
            const nx = dx / dist;
            const nz = dz / dist;
            rx = pillar.x + nx * minDist;
            rz = pillar.z + nz * minDist;
          } else {
            rx = pillar.x;
            rz = pillar.z + minDist;
          }
        }
      }
    }
  }

  if (hitPillar) {
    const finalClamp = clampToWalkableArena(rx, rz, radius, arena, gates);
    rx = finalClamp.x;
    rz = finalClamp.z;
    if (finalClamp.clamped) {
      hitWall = true;
    }
  }

  return { x: rx, z: rz, hitWall, hitPillar };
}

/**
 * Closest-point distance squared from point `(px, pz)` to line segment `A -> B`
 * in the XZ plane, together with the clamped segment parameter `t ∈ [0, 1]`.
 */
export function pointToSegmentDistSqXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { readonly distSq: number; readonly t: number; readonly closestX: number; readonly closestZ: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const abLenSq = abx * abx + abz * abz;
  if (abLenSq <= 1e-10) {
    const dx = px - ax;
    const dz = pz - az;
    return { distSq: dx * dx + dz * dz, t: 0, closestX: ax, closestZ: az };
  }
  const apx = px - ax;
  const apz = pz - az;
  const rawT = (apx * abx + apz * abz) / abLenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const closestX = ax + abx * t;
  const closestZ = az + abz * t;
  const dx = px - closestX;
  const dz = pz - closestZ;
  return { distSq: dx * dx + dz * dz, t, closestX, closestZ };
}

/**
 * Earliest intersection parameter `t ∈ [0, 1]` of segment `A -> B` against circle
 * `(cx, cz, radius)` in the XZ plane, or `null` when disjoint.
 */
export function segmentCircleHitT(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  radius: number,
): number | null {
  const dx = bx - ax;
  const dz = bz - az;
  const fx = ax - cx;
  const fz = az - cz;
  const rSq = radius * radius;

  // Already overlapping at segment start.
  if (fx * fx + fz * fz <= rSq) {
    return 0;
  }

  const a = dx * dx + dz * dz;
  if (a <= 1e-10) {
    return null;
  }

  const b = 2 * (fx * dx + fz * dz);
  const c = fx * fx + fz * fz - rSq;
  const disc = b * b - 4 * a * c;
  if (disc < 0) {
    return null;
  }

  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) / (2 * a);
  if (t1 >= 0 && t1 <= 1) {
    return t1;
  }
  const t2 = (-b + sqrtDisc) / (2 * a);
  if (t2 >= 0 && t2 <= 1) {
    return t2;
  }
  return null;
}

/**
 * Tests segment `A -> B` against all pillars in the spatial hash and against
 * the unlocked arena boundary/closed gates. Returns earliest impact point when
 * blocked so thrown Riftblades plant cleanly on pillars or walls without tunneling.
 */
export function sweepSegmentAgainstArena(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  radius: number,
  arena: ArenaConfig,
  gates: OpenGatesState,
  pillars: readonly PillarObstacle[],
  pillarHash: SpatialHash3D<number>,
): { readonly hit: boolean; readonly x: number; readonly z: number; readonly t: number } {
  let bestT = 1;
  let hit = false;

  // Check pillar obstacles along segment bounding box.
  const minX = Math.min(ax, bx) - radius - 1.5;
  const maxX = Math.max(ax, bx) + radius + 1.5;
  const minZ = Math.min(az, bz) - radius - 1.5;
  const maxZ = Math.max(az, bz) + radius + 1.5;
  const candidates = pillarHash.queryBox({
    min: { x: minX, y: -2, z: minZ },
    max: { x: maxX, y: 6, z: maxZ },
  });

  for (let c = 0; c < candidates.length; c++) {
    const pillar = pillars[candidates[c]!]!;
    const tHit = segmentCircleHitT(ax, az, bx, bz, pillar.x, pillar.z, pillar.radius + radius);
    if (tHit !== null && tHit < bestT) {
      bestT = tHit;
      hit = true;
    }
  }

  // Test endpoint against arena walls / closed gates; binary-search exact boundary t if outside.
  const testX = ax + (bx - ax) * bestT;
  const testZ = az + (bz - az) * bestT;
  if (!isPointInWalkableArena(testX, testZ, radius, arena, gates)) {
    let lo = 0;
    let hi = bestT;
    for (let iter = 0; iter < 10; iter++) {
      const mid = (lo + hi) * 0.5;
      const mx = ax + (bx - ax) * mid;
      const mz = az + (bz - az) * mid;
      if (isPointInWalkableArena(mx, mz, radius, arena, gates)) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    bestT = lo;
    hit = true;
  }

  const finalX = ax + (bx - ax) * bestT;
  const finalZ = az + (bz - az) * bestT;
  if (hit) {
    const safe = clampToWalkableArena(finalX, finalZ, radius, arena, gates);
    return { hit: true, x: safe.x, z: safe.z, t: bestT };
  }
  return { hit: false, x: bx, z: bz, t: 1 };
}
