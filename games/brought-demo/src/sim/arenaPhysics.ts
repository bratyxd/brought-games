import {
  DEFAULT_GRAVITY_3D,
  RAPIER,
  createWorld3D,
  initPhysics3D,
  isPhysics3DInitialized,
} from 'brought/physics3d';
import {
  ARENA_RADIUS,
  PILLAR_HEIGHT,
  PILLAR_POSITIONS,
  PILLAR_RADIUS,
  PLAYER_HEIGHT,
} from './constants.ts';

export interface ResolvedArenaPosition {
  readonly x: number;
  readonly z: number;
  readonly hitObstacle: boolean;
}

export interface ArenaPhysicsCollider {
  readonly backend: 'rapier3d' | 'analytic';
  resolveCircle(x: number, z: number, radius: number): ResolvedArenaPosition;
  dispose(): void;
}

function clampToArenaRadius(
  x: number,
  z: number,
  radius: number,
): ResolvedArenaPosition {
  const maxDist = Math.max(0.5, ARENA_RADIUS - radius);
  const distSq = x * x + z * z;
  if (distSq <= maxDist * maxDist) {
    return { x, z, hitObstacle: false };
  }
  const dist = Math.sqrt(distSq);
  const scale = maxDist / dist;
  return {
    x: x * scale,
    z: z * scale,
    hitObstacle: true,
  };
}

function resolveAgainstPillar(
  x: number,
  z: number,
  radius: number,
  px: number,
  pz: number,
): ResolvedArenaPosition {
  const dx = x - px;
  const dz = z - pz;
  const minDist = PILLAR_RADIUS + radius;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minDist * minDist) {
    return { x, z, hitObstacle: false };
  }
  if (distSq <= 1e-12) {
    return { x: px + minDist, z: pz, hitObstacle: true };
  }
  const dist = Math.sqrt(distSq);
  const push = minDist / dist;
  return {
    x: px + dx * push,
    z: pz + dz * push,
    hitObstacle: true,
  };
}

/**
 * Deterministic analytic arena collider matching the static Rapier3D geometry.
 * Used as a synchronous fallback (for example in `src/lint.ts`).
 */
export function createAnalyticArenaCollider(): ArenaPhysicsCollider {
  return {
    backend: 'analytic',
    resolveCircle(x: number, z: number, radius: number): ResolvedArenaPosition {
      let curX = x;
      let curZ = z;
      let hit = false;

      for (const pillar of PILLAR_POSITIONS) {
        const resolved = resolveAgainstPillar(curX, curZ, radius, pillar.x, pillar.z);
        curX = resolved.x;
        curZ = resolved.z;
        if (resolved.hitObstacle) {
          hit = true;
        }
      }

      const clamped = clampToArenaRadius(curX, curZ, radius);
      return {
        x: clamped.x,
        z: clamped.z,
        hitObstacle: hit || clamped.hitObstacle,
      };
    },
    dispose(): void {
      // No native WASM allocations to release.
    },
  };
}

/**
 * Deterministic static-geometry Rapier3D arena collider built with `@dimforge/rapier3d-compat`.
 *
 * Uses real Rapier3D fixed rigid bodies + cylinder colliders for the arena monoliths
 * and queries Rapier3D `intersectionsWithShape` to detect pillar contacts deterministically
 * while keeping zero mutable cross-tick state (100% snapshot & rollback safe).
 */
export function createRapierArenaCollider(): ArenaPhysicsCollider {
  if (!isPhysics3DInitialized()) {
    throw new Error('Call and await initPhysics3D() before createRapierArenaCollider().');
  }

  const world = createWorld3D({ x: 0, y: 0, z: 0 });
  const pillarByColliderHandle = new Map<number, { readonly x: number; readonly z: number }>();

  for (const pillar of PILLAR_POSITIONS) {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(pillar.x, PILLAR_HEIGHT * 0.5, pillar.z),
    );
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cylinder(PILLAR_HEIGHT * 0.5, PILLAR_RADIUS),
      body,
    );
    pillarByColliderHandle.set(collider.handle, pillar);
  }

  // Commit initial static collider BVH once.
  world.step();

  let disposed = false;

  return {
    backend: 'rapier3d',
    resolveCircle(x: number, z: number, radius: number): ResolvedArenaPosition {
      if (disposed) {
        return clampToArenaRadius(x, z, radius);
      }

      let curX = x;
      let curZ = z;
      let hit = false;

      const probe = new RAPIER.Ball(radius);
      const overlapping: Array<{ readonly x: number; readonly z: number }> = [];

      world.intersectionsWithShape(
        { x: curX, y: PLAYER_HEIGHT, z: curZ },
        { x: 0, y: 0, z: 0, w: 1 },
        probe,
        (collider) => {
          const pillar = pillarByColliderHandle.get(collider.handle);
          if (pillar !== undefined) {
            overlapping.push(pillar);
          }
          return true;
        },
      );

      for (const pillar of overlapping) {
        const resolved = resolveAgainstPillar(curX, curZ, radius, pillar.x, pillar.z);
        curX = resolved.x;
        curZ = resolved.z;
        if (resolved.hitObstacle) {
          hit = true;
        }
      }

      const clamped = clampToArenaRadius(curX, curZ, radius);
      return {
        x: clamped.x,
        z: clamped.z,
        hitObstacle: hit || clamped.hitObstacle,
      };
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      pillarByColliderHandle.clear();
      world.free();
    },
  };
}

export interface RapierImpulseSimulationInput {
  readonly startPosition: { readonly x: number; readonly y: number; readonly z: number };
  readonly linearImpulse: { readonly x: number; readonly y: number; readonly z: number };
  readonly steps: number;
}

export interface RapierImpulseSimulationResult {
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  readonly velocity: { readonly x: number; readonly y: number; readonly z: number };
}

/**
 * Self-contained deterministic Rapier3D rigid-body bounce simulation over the Prism Orbit
 * arena floor and monolith pillars. Useful for verified 3D physics tests and deterministic
 * debris/impulse probes.
 */
export async function simulateRapierArenaBounce(
  input: RapierImpulseSimulationInput,
): Promise<RapierImpulseSimulationResult> {
  await initPhysics3D();
  const world = createWorld3D(DEFAULT_GRAVITY_3D);
  try {
    const floor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    world.createCollider(RAPIER.ColliderDesc.cylinder(0.5, ARENA_RADIUS), floor);

    for (const pillar of PILLAR_POSITIONS) {
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(pillar.x, PILLAR_HEIGHT * 0.5, pillar.z),
      );
      world.createCollider(
        RAPIER.ColliderDesc.cylinder(PILLAR_HEIGHT * 0.5, PILLAR_RADIUS).setRestitution(0.6),
        body,
      );
    }

    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(
        input.startPosition.x,
        input.startPosition.y,
        input.startPosition.z,
      ),
    );
    world.createCollider(RAPIER.ColliderDesc.ball(0.45).setRestitution(0.45), body);
    body.applyImpulse(input.linearImpulse, true);

    for (let i = 0; i < input.steps; i++) {
      world.step();
    }

    const pos = body.translation();
    const vel = body.linvel();
    return {
      position: { x: pos.x, y: pos.y, z: pos.z },
      velocity: { x: vel.x, y: vel.y, z: vel.z },
    };
  } finally {
    world.free();
  }
}
