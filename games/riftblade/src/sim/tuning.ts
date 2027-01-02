import { z } from 'brought/core';
import rawTuning from '../data/tuning.json' with { type: 'json' };

export const ZoneIdSchema = z.enum(['causeway', 'cloister', 'sanctum']);
export type ZoneId = z.infer<typeof ZoneIdSchema>;

export const EnemyArchetypeSchema = z.enum(['stalker', 'caster', 'sentinel', 'boss']);
export type EnemyArchetype = z.infer<typeof EnemyArchetypeSchema>;

export const RuneIdSchema = z.enum([
  'twin_echo',
  'chrono_edge',
  'shatterstep',
  'siphon_tether',
  'gale_cleave',
  'iron_aegis',
]);
export type RuneId = z.infer<typeof RuneIdSchema>;

export const ALL_RUNE_IDS: readonly RuneId[] = [
  'twin_echo',
  'chrono_edge',
  'shatterstep',
  'siphon_tether',
  'gale_cleave',
  'iron_aegis',
] as const;

const ComboAttackSchema = z.object({
  step: z.int().min(1).max(4),
  windupSec: z.number().positive(),
  activeSec: z.number().positive(),
  recoverySec: z.number().positive(),
  damageMult: z.number().positive(),
  poiseDamage: z.number().min(0),
  range: z.number().positive(),
  arcHalfRad: z.number().positive(),
  lungeSpeed: z.number().min(0),
  aetherGain: z.number().min(0),
  knockback: z.number().min(0),
});

const EnemyTuningSchema = z.object({
  maxHp: z.number().positive(),
  maxPoise: z.number().positive(),
  moveSpeed: z.number().positive(),
  radius: z.number().positive(),
  height: z.number().positive(),
  aggroRange: z.number().positive(),
  attackRange: z.number().positive(),
  preferredRange: z.number().positive(),
  windupSec: z.number().positive(),
  activeSec: z.number().positive(),
  recoverySec: z.number().positive(),
  cooldownSec: z.number().positive(),
  damage: z.number().positive(),
  poiseDamage: z.number().min(0),
  xpValue: z.int().min(1),
  projectileSpeed: z.number().min(0),
  frontalShieldDot: z.number().min(0).max(1),
  frontalDamageMult: z.number().min(0).max(1),
  leapRadius: z.number().min(0),
  beamWidth: z.number().min(0),
  beamLength: z.number().min(0),
  phase2HpRatio: z.number().min(0).max(1),
});

export const GameTuningSchema = z.object({
  hero: z.object({
    moveSpeed: z.number().positive(),
    acceleration: z.number().positive(),
    radius: z.number().positive(),
    height: z.number().positive(),
    baseMaxHp: z.number().positive(),
    baseAttackPower: z.number().positive(),
    baseMaxAether: z.number().positive(),
    aetherRegenPerSec: z.number().min(0),
    maxFlaskCharges: z.int().min(1),
    flaskHealPercent: z.number().positive().max(1),
    dashSpeed: z.number().positive(),
    dashDurationSec: z.number().positive(),
    dashIFrameSec: z.number().positive(),
    dashCooldownSec: z.number().positive(),
    dashMaxCharges: z.int().min(1),
    hitstunSec: z.number().positive(),
    postHitInvulnSec: z.number().positive(),
    chargeThresholdSec: z.number().positive(),
    comboResetWindowSec: z.number().positive(),
    actionBufferSec: z.number().positive(),
    coyoteGraceSec: z.number().positive(),
    softAimRange: z.number().positive(),
    softAimConeCos: z.number().min(-1).max(1),
  }),
  combo: z.array(ComboAttackSchema).length(4),
  riftblade: z.object({
    throwSpeed: z.number().positive(),
    recallSpeed: z.number().positive(),
    maxRange: z.number().positive(),
    plantDurationSec: z.number().positive(),
    throwCooldownSec: z.number().positive(),
    throwDamageMult: z.number().positive(),
    throwPoise: z.number().min(0),
    recallBaseDamageMult: z.number().positive(),
    recallRuptureMult: z.number().positive(),
    recallPoise: z.number().min(0),
    recallPullDistance: z.number().min(0),
    tetherDurationSec: z.number().positive(),
    aetherCostThrow: z.number().min(0),
    aetherGainPerRupture: z.number().min(0),
    hitRadius: z.number().positive(),
    recallWidth: z.number().positive(),
    warpDurationSec: z.number().positive(),
    warpNovaRadius: z.number().positive(),
    warpNovaDamageMult: z.number().positive(),
    warpNovaPoise: z.number().min(0),
    warpCooldownSec: z.number().positive(),
    lungeDistance: z.number().positive(),
    lungeDamageMult: z.number().positive(),
    lungePoise: z.number().min(0),
  }),
  chrono: z.object({
    durationSec: z.number().positive(),
    enemyTimeUnitsNormal: z.int().min(1),
    enemyTimeUnitsChrono: z.int().min(1),
    critDamageMult: z.number().positive(),
    critPoiseMult: z.number().positive(),
    aetherRestore: z.number().min(0),
    dodgeDetectPadding: z.number().min(0),
    chronoEdgeDurationMult: z.number().positive(),
    chronoEdgeSpeedMult: z.number().positive(),
    chronoEdgeCritBonus: z.number().min(0),
  }),
  poise: z.object({
    staggerDurationSec: z.number().positive(),
    staggeredDamageMult: z.number().positive(),
    executeBonusDamageMult: z.number().positive(),
    executeShockwaveRadius: z.number().positive(),
    executeShockwaveDamageMult: z.number().positive(),
    executeAetherGain: z.number().min(0),
    regenDelaySec: z.number().positive(),
    regenPerSec: z.number().min(0),
  }),
  progression: z.object({
    baseXpToNext: z.int().min(1),
    xpGrowthFactor: z.number().positive(),
    hpPerLevel: z.number().positive(),
    attackPerLevel: z.number().positive(),
    aetherPerLevel: z.number().positive(),
    flaskProgressPerKill: z.number().min(0),
    flaskProgressPerExecute: z.number().min(0),
    flaskProgressThreshold: z.number().positive(),
    shardMagnetRadius: z.number().positive(),
    shardCollectRadius: z.number().positive(),
    shardSpeed: z.number().positive(),
    shrineHealPercent: z.number().positive().max(1),
  }),
  runes: z.object({
    twin_echo: z.object({
      echoDelaySec: z.number().positive(),
      echoRadius: z.number().positive(),
      echoDamageMult: z.number().positive(),
      echoPoise: z.number().min(0),
    }),
    chrono_edge: z.object({
      durationMult: z.number().positive(),
      moveSpeedMult: z.number().positive(),
      critBonusMult: z.number().min(0),
    }),
    shatterstep: z.object({
      novaRadiusMult: z.number().positive(),
      novaPoiseMult: z.number().positive(),
    }),
    siphon_tether: z.object({
      healPercentPerRupture: z.number().positive().max(1),
      bonusAetherPerRupture: z.number().min(0),
    }),
    gale_cleave: z.object({
      waveRange: z.number().positive(),
      waveSpeed: z.number().positive(),
      waveRadius: z.number().positive(),
      waveDamageMult: z.number().positive(),
      wavePoise: z.number().min(0),
    }),
    iron_aegis: z.object({
      maxHpBonus: z.number().positive(),
      extraFlaskCharges: z.int().min(1),
      hyperArmorDamageMult: z.number().positive().max(1),
    }),
  }),
  enemies: z.object({
    stalker: EnemyTuningSchema,
    caster: EnemyTuningSchema,
    sentinel: EnemyTuningSchema,
    boss: EnemyTuningSchema,
  }),
  arena: z.object({
    playerSpawn: z.object({ x: z.number(), y: z.number(), z: z.number() }),
    bossSpawn: z.object({ x: z.number(), y: z.number(), z: z.number() }),
    zones: z.array(
      z.object({
        id: ZoneIdSchema,
        minX: z.number(),
        maxX: z.number(),
        minZ: z.number(),
        maxZ: z.number(),
        centerX: z.number(),
        centerZ: z.number(),
      }),
    ),
    bridges: z.array(
      z.object({
        fromZone: ZoneIdSchema,
        toZone: ZoneIdSchema,
        minX: z.number(),
        maxX: z.number(),
        minZ: z.number(),
        maxZ: z.number(),
      }),
    ),
    gates: z.array(
      z.object({
        zone: ZoneIdSchema,
        z: z.number(),
        halfWidth: z.number().positive(),
      }),
    ),
    shrines: z.array(
      z.object({
        zone: ZoneIdSchema,
        x: z.number(),
        z: z.number(),
        interactRadius: z.number().positive(),
      }),
    ),
    pillars: z.array(
      z.object({
        zone: ZoneIdSchema,
        x: z.number(),
        z: z.number(),
        radius: z.number().positive(),
        height: z.number().positive(),
      }),
    ),
  }),
  juice: z.object({
    hitFlashDurationSec: z.number().positive(),
    damageFloatDurationSec: z.number().positive(),
    hitStopMsLight: z.number().min(0),
    hitStopMsHeavy: z.number().min(0),
    hitStopMsPoiseBreak: z.number().min(0),
    hitStopMsExecute: z.number().min(0),
    hitStopMsBossPhase: z.number().min(0),
    traumaLight: z.number().min(0).max(1),
    traumaHeavy: z.number().min(0).max(1),
    traumaWarpNova: z.number().min(0).max(1),
    traumaPoiseBreak: z.number().min(0).max(1),
    traumaHeroHit: z.number().min(0).max(1),
    traumaBossSlam: z.number().min(0).max(1),
    particlesHit: z.int().min(0),
    particlesRupture: z.int().min(0),
    particlesWarpNova: z.int().min(0),
    particlesDeath: z.int().min(0),
    particlesBossDefeat: z.int().min(0),
    audioPitchJitter: z.number().min(0).max(0.5),
  }),
});

export type GameTuning = z.infer<typeof GameTuningSchema>;
export type EnemyTuning = z.infer<typeof EnemyTuningSchema>;
export type ComboAttackTuning = z.infer<typeof ComboAttackSchema>;

export const GAME_TUNING: GameTuning = GameTuningSchema.parse(rawTuning);

export function loadGameTuning(raw: unknown = rawTuning): GameTuning {
  return GameTuningSchema.parse(raw);
}
