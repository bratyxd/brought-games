export interface Vec2XZ {
  readonly x: number;
  readonly z: number;
}

export const ARENA_RADIUS = 10.4 as const;
export const PILLAR_RADIUS = 0.85 as const;
export const PILLAR_HEIGHT = 2.6 as const;

export const PILLAR_POSITIONS: readonly Vec2XZ[] = Object.freeze([
  Object.freeze({ x: 4.6, z: 4.6 }),
  Object.freeze({ x: -4.6, z: 4.6 }),
  Object.freeze({ x: -4.6, z: -4.6 }),
  Object.freeze({ x: 4.6, z: -4.6 }),
]);

export const PLAYER_RADIUS = 0.62 as const;
export const PLAYER_HEIGHT = 0.88 as const;
export const PLAYER_SPEED = 7.6 as const;
export const PLAYER_MAX_HP = 5 as const;

export const AUTO_FIRE_SECONDS = 0.24 as const;
export const AIM_MIN_DISTANCE = 0.05 as const;

export const PULSE_COOLDOWN_SECONDS = 2.4 as const;
export const PULSE_RADIUS = 4.9 as const;
export const PULSE_DAMAGE = 3 as const;
export const PULSE_RING_SECONDS = 0.42 as const;

export const INVULN_SECONDS = 0.85 as const;
export const HIT_FLASH_SECONDS = 0.14 as const;

export const PROJECTILE_SPEED = 17.0 as const;
export const PROJECTILE_RADIUS = 0.24 as const;
export const PROJECTILE_LIFETIME_SECONDS = 1.05 as const;
export const PROJECTILE_DAMAGE = 1 as const;

export const SHARD_RADIUS = 0.34 as const;
export const SHARD_HEIGHT = 0.72 as const;
export const SHARD_MAGNET_RADIUS = 3.5 as const;
export const SHARD_MAGNET_SPEED = 9.5 as const;
export const SHARD_PICKUP_RADIUS = 1.05 as const;
export const SHARD_LIFETIME_SECONDS = 10.0 as const;
export const SHARD_BASE_POINTS = 25 as const;

export const COMBO_WINDOW_SECONDS = 3.5 as const;

export const ENEMY_RADIUS = 0.56 as const;
export const ENEMY_MAX_ACTIVE_BASE = 5 as const;
export const ENEMY_MAX_ACTIVE_CAP = 14 as const;
export const WAVE_BASE_TARGET_KILLS = 6 as const;

export const DEFAULT_RNG_SEED = 0x50524953 as const; // 'PRIS'
