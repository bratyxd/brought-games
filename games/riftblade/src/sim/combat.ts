import { Clock, Ops, type SpatialHash3D, createSpatialHash3D } from 'brought/core';
import type { EnemyArchetype, RuneId } from './tuning.ts';

export interface ComboStepSpec {
  readonly step: number;
  readonly windupSec: number;
  readonly activeSec: number;
  readonly recoverySec: number;
  readonly damageMult: number;
  readonly poiseDamage: number;
  readonly range: number;
  readonly arcHalfRad: number;
  readonly lungeSpeed: number;
  readonly aetherGain: number;
  readonly knockback: number;
}

export interface CombatTuningView {
  readonly hero: {
    readonly moveSpeed: number;
    readonly hitstunSec: number;
    readonly postHitInvulnSec: number;
    readonly softAimRange: number;
    readonly softAimConeCos: number;
  };
  readonly combo: readonly ComboStepSpec[];
  readonly chrono: {
    readonly durationSec: number;
    readonly enemyTimeUnitsNormal: number;
    readonly enemyTimeUnitsChrono: number;
    readonly critDamageMult: number;
    readonly critPoiseMult: number;
    readonly aetherRestore: number;
    readonly dodgeDetectPadding: number;
    readonly chronoEdgeDurationMult: number;
    readonly chronoEdgeSpeedMult: number;
    readonly chronoEdgeCritBonus: number;
  };
  readonly poise: {
    readonly staggerDurationSec: number;
    readonly staggeredDamageMult: number;
    readonly executeBonusDamageMult: number;
    readonly executeShockwaveRadius: number;
    readonly executeShockwaveDamageMult: number;
    readonly executeAetherGain: number;
    readonly regenDelaySec: number;
    readonly regenPerSec: number;
  };
  readonly runes: {
    readonly twin_echo: {
      readonly echoDelaySec: number;
      readonly echoRadius: number;
      readonly echoDamageMult: number;
      readonly echoPoise: number;
    };
    readonly chrono_edge: {
      readonly durationMult: number;
      readonly moveSpeedMult: number;
      readonly critBonusMult: number;
    };
    readonly shatterstep: {
      readonly novaRadiusMult: number;
      readonly novaPoiseMult: number;
    };
    readonly siphon_tether: {
      readonly healPercentPerRupture: number;
      readonly bonusAetherPerRupture: number;
    };
    readonly gale_cleave: {
      readonly waveRange: number;
      readonly waveSpeed: number;
      readonly waveRadius: number;
      readonly waveDamageMult: number;
      readonly wavePoise: number;
    };
    readonly iron_aegis: {
      readonly maxHpBonus: number;
      readonly extraFlaskCharges: number;
      readonly hyperArmorDamageMult: number;
    };
  };
  readonly enemies: {
    readonly [K in EnemyArchetype]: {
      readonly maxHp: number;
      readonly maxPoise: number;
      readonly moveSpeed: number;
      readonly radius: number;
      readonly height: number;
      readonly aggroRange: number;
      readonly attackRange: number;
      readonly preferredRange: number;
      readonly windupSec: number;
      readonly activeSec: number;
      readonly recoverySec: number;
      readonly cooldownSec: number;
      readonly damage: number;
      readonly poiseDamage: number;
      readonly xpValue: number;
      readonly projectileSpeed: number;
      readonly frontalShieldDot: number;
      readonly frontalDamageMult: number;
      readonly leapRadius: number;
      readonly beamWidth: number;
      readonly beamLength: number;
      readonly phase2HpRatio: number;
    };
  };
}

export interface SoftAimCandidate {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export function hasRune(runes: readonly RuneId[], target: RuneId): boolean {
  for (let i = 0; i < runes.length; i++) {
    if (runes[i] === target) return true;
  }
  return false;
}

export function getComboSpec(tuning: CombatTuningView, step: 1 | 2 | 3 | 4): ComboStepSpec {
  const index = Math.max(0, Math.min(3, step - 1));
  return tuning.combo[index]!;
}

export function nextMeleeComboStep(currentStep: number): 1 | 2 | 3 {
  if (currentStep === 1) return 2;
  if (currentStep === 2) return 3;
  return 1;
}

export function normalizeDirXZ(dx: number, dz: number, fallbackYaw: number): {
  readonly dirX: number;
  readonly dirZ: number;
  readonly yaw: number;
} {
  const lenSq = dx * dx + dz * dz;
  if (lenSq > 1e-8) {
    const len = Math.sqrt(lenSq);
    const dirX = dx / len;
    const dirZ = dz / len;
    return { dirX, dirZ, yaw: Ops.atan2(dirX, dirZ) };
  }
  return {
    dirX: Ops.sin(fallbackYaw),
    dirZ: Ops.cos(fallbackYaw),
    yaw: fallbackYaw,
  };
}

/**
 * Magnetizes an attack or throw direction smoothly toward the nearest living
 * enemy inside the configured soft-aim cone (`softAimRange`, `softAimConeCos`).
 * Ties break deterministically by lowest ascending entity ID.
 */
export function resolveSoftAimDirection(
  heroX: number,
  heroZ: number,
  baseDirX: number,
  baseDirZ: number,
  enemies: readonly SoftAimCandidate[],
  range: number,
  coneCos: number,
): { readonly dirX: number; readonly dirZ: number; readonly yaw: number; readonly targetId: number | null } {
  const maxDistSq = range * range;
  let bestId: number | null = null;
  let bestDistSq = Number.MAX_VALUE;
  let bestDirX = baseDirX;
  let bestDirZ = baseDirZ;

  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i]!;
    const dx = enemy.x - heroX;
    const dz = enemy.z - heroZ;
    const distSq = dx * dx + dz * dz;
    if (distSq > maxDistSq || distSq <= 1e-8) continue;
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const nz = dz / dist;
    const dot = nx * baseDirX + nz * baseDirZ;
    if (dot < coneCos) continue;
    if (distSq < bestDistSq || (distSq === bestDistSq && (bestId === null || enemy.id < bestId))) {
      bestDistSq = distSq;
      bestId = enemy.id;
      bestDirX = nx;
      bestDirZ = nz;
    }
  }

  return {
    dirX: bestDirX,
    dirZ: bestDirZ,
    yaw: Ops.atan2(bestDirX, bestDirZ),
    targetId: bestId,
  };
}

/**
 * Deterministic XZ melee arc check using `Ops.cos`.
 * Point-blank overlapping targets are always struck cleanly so enemies pressed
 * against the Hero's chest never whiff behind the arc apex.
 */
export function isTargetInMeleeArc(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  targetX: number,
  targetZ: number,
  targetRadius: number,
  range: number,
  arcHalfRad: number,
): boolean {
  const dx = targetX - originX;
  const dz = targetZ - originZ;
  const maxReach = range + targetRadius;
  const distSq = dx * dx + dz * dz;
  if (distSq > maxReach * maxReach) return false;
  const pointBlank = targetRadius + 0.5;
  if (distSq <= pointBlank * pointBlank) return true;

  const dist = Math.sqrt(distSq);
  const dot = (dx * dirX + dz * dirZ) / dist;
  return dot >= Ops.cos(arcHalfRad);
}

/**
 * Returns `true` when an incoming strike from `(attackerX, attackerZ)` strikes
 * within an enemy's frontal tower-shield cone (Sentinel archetype).
 */
export function isFrontalShieldBlocked(
  attackerX: number,
  attackerZ: number,
  enemyX: number,
  enemyZ: number,
  enemyFacingYaw: number,
  frontalShieldDot: number,
): boolean {
  if (frontalShieldDot <= 0) return false;
  const dx = attackerX - enemyX;
  const dz = attackerZ - enemyZ;
  const distSq = dx * dx + dz * dz;
  if (distSq <= 1e-8) return false;
  const dist = Math.sqrt(distSq);
  const fx = Ops.sin(enemyFacingYaw);
  const fz = Ops.cos(enemyFacingYaw);
  const dot = (dx * fx + dz * fz) / dist;
  return dot >= frontalShieldDot;
}

export interface EnemyHitCalcInput {
  readonly baseDamage: number;
  readonly basePoise: number;
  readonly attackerX: number;
  readonly attackerZ: number;
  readonly enemyX: number;
  readonly enemyZ: number;
  readonly enemyFacingYaw: number;
  readonly archetype: EnemyArchetype;
  readonly isStaggered: boolean;
  readonly isChronoCrit: boolean;
  readonly canExecute: boolean;
  readonly bypassShield: boolean;
  readonly runes: readonly RuneId[];
  readonly tuning: CombatTuningView;
}

export interface EnemyHitCalcOutput {
  readonly damage: number;
  readonly poiseDamage: number;
  readonly isCrit: boolean;
  readonly isExecute: boolean;
  readonly isShieldBlocked: boolean;
}

/**
 * Computes deterministic final HP damage, Poise damage, and combat flags
 * (frontal tower-shield mitigation, Chrono-Break Rift Crit, Stagger vulnerability,
 * and Rift Execution finisher multiplier).
 */
export function calculateEnemyHit(input: EnemyHitCalcInput): EnemyHitCalcOutput {
  const enemySpec = input.tuning.enemies[input.archetype];
  const shielded =
    !input.bypassShield &&
    !input.isStaggered &&
    isFrontalShieldBlocked(
      input.attackerX,
      input.attackerZ,
      input.enemyX,
      input.enemyZ,
      input.enemyFacingYaw,
      enemySpec.frontalShieldDot,
    );

  let damage = input.baseDamage;
  let poiseDamage = input.basePoise;

  if (shielded) {
    damage *= enemySpec.frontalDamageMult;
    poiseDamage *= 0.25;
  }

  let isCrit = false;
  if (input.isChronoCrit) {
    isCrit = true;
    const critBonus = hasRune(input.runes, 'chrono_edge')
      ? input.tuning.runes.chrono_edge.critBonusMult
      : 0;
    damage *= input.tuning.chrono.critDamageMult + critBonus;
    poiseDamage *= input.tuning.chrono.critPoiseMult;
  }

  let isExecute = false;
  if (input.isStaggered) {
    damage *= input.tuning.poise.staggeredDamageMult;
    if (input.canExecute) {
      isExecute = true;
      damage *= input.tuning.poise.executeBonusDamageMult;
    }
  }

  return {
    damage: Math.max(1, Math.round(damage)),
    poiseDamage: Math.max(0, Math.round(poiseDamage)),
    isCrit,
    isExecute,
    isShieldBlocked: shielded,
  };
}

export interface HeroDamageEvalInput {
  readonly rawDamage: number;
  readonly time: Clock.Time<60>;
  readonly invulnUntil: Clock.Deadline<60> | null;
  readonly hyperArmorUntil: Clock.Deadline<60> | null;
  readonly runes: readonly RuneId[];
  readonly tuning: CombatTuningView;
}

export interface HeroDamageEvalOutput {
  readonly applied: boolean;
  readonly damage: number;
  readonly causesHitstun: boolean;
  readonly hyperArmored: boolean;
}

/**
 * Evaluates incoming Hero damage against i-frames and `iron_aegis` Hyper-Armor.
 */
export function evaluateHeroIncomingDamage(input: HeroDamageEvalInput): HeroDamageEvalOutput {
  if (input.invulnUntil !== null && !Clock.reached(input.time, input.invulnUntil)) {
    return { applied: false, damage: 0, causesHitstun: false, hyperArmored: false };
  }

  const hyperArmored =
    input.hyperArmorUntil !== null && !Clock.reached(input.time, input.hyperArmorUntil);

  const mult =
    hyperArmored && hasRune(input.runes, 'iron_aegis')
      ? input.tuning.runes.iron_aegis.hyperArmorDamageMult
      : 1;

  const damage = Math.max(1, Math.round(input.rawDamage * mult));
  return {
    applied: true,
    damage,
    causesHitstun: !hyperArmored,
    hyperArmored,
  };
}

/**
 * Builds an ephemeral deterministic `SpatialHash3D` indexing candidate targets
 * by ascending array index.
 */
export function buildTargetSpatialHash(
  targets: readonly SoftAimCandidate[],
  cellSize: number = 4,
): SpatialHash3D<number> {
  const hash = createSpatialHash3D<number>(cellSize);
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!;
    hash.insertPoint(i, t.x, 0, t.z, t.radius);
  }
  return hash;
}

/**
 * Tests whether `(px, pz)` lies within a ground telegraph footprint (plus optional
 * `padding` used for generous Chrono-Break perfect-dodge detection).
 */
export function isPointInTelegraph(
  px: number,
  pz: number,
  telegraph: {
    readonly shape: 'circle' | 'cone' | 'line';
    readonly x: number;
    readonly z: number;
    readonly yaw: number;
    readonly radius: number;
    readonly length: number;
    readonly width: number;
    readonly angleRad: number;
  },
  padding: number = 0,
): boolean {
  if (telegraph.shape === 'circle') {
    const dx = px - telegraph.x;
    const dz = pz - telegraph.z;
    const r = telegraph.radius + padding;
    return dx * dx + dz * dz <= r * r;
  }

  const dirX = Ops.sin(telegraph.yaw);
  const dirZ = Ops.cos(telegraph.yaw);

  if (telegraph.shape === 'cone') {
    return isTargetInMeleeArc(
      telegraph.x,
      telegraph.z,
      dirX,
      dirZ,
      px,
      pz,
      padding,
      telegraph.radius,
      telegraph.angleRad * 0.5,
    );
  }

  // 'line': oriented box starting at (x, z) along (dirX, dirZ) of length `length` and width `width`.
  const relX = px - telegraph.x;
  const relZ = pz - telegraph.z;
  const along = relX * dirX + relZ * dirZ;
  if (along < -padding || along > telegraph.length + padding) {
    return false;
  }
  const perp = Math.abs(relX * dirZ - relZ * dirX);
  return perp <= telegraph.width * 0.5 + padding;
}
