import { Clock, Ops, Vec2, type Query } from 'brought/core';
import type { GameTuning, ZoneEnemySpawn } from '../data/schemas.ts';

export type ReadonlyGameTuning = Query.ReadonlyValue<GameTuning>;
import {
  ActorRenderable,
  ActorVisual,
  Collider,
  EnemyAiState,
  EnemyData,
  EnemyTag,
  Game,
  Health,
  PlayerCombatState,
  PlayerStats,
  PlayerTag,
  STEP,
  Transform2D,
} from './schema.ts';
import { getZoneDef } from './zones.ts';

export function durationFromSec(seconds: number): Clock.Duration<60> {
  const result = Clock.durationRaw(STEP, seconds);
  if (!result.ok) {
    return Clock.durationOfSteps(STEP, 1);
  }
  return result.value;
}

export function deadlineFromSec(time: Clock.Time<60>, seconds: number): Clock.Deadline<60> {
  return Clock.deadline(time, durationFromSec(seconds));
}

export function computePlayerAttack(
  level: number,
  bladeTier: number,
  tuning: ReadonlyGameTuning,
): number {
  return (
    tuning.player.baseAttack +
    (level - 1) * tuning.progression.attackPerLevel +
    bladeTier * tuning.progression.bladeAttackBonus
  );
}

export function computePlayerArmor(armorTier: number, tuning: ReadonlyGameTuning): number {
  return armorTier * tuning.progression.armorDefenseBonus;
}

export function computePotionHeal(satchelTier: number, tuning: ReadonlyGameTuning): number {
  return tuning.player.basePotionHeal + satchelTier * tuning.progression.satchelHealBonus;
}

export function computeCosHalfAngle(arcDeg: number): number {
  const halfRad = (arcDeg * 0.5 * Math.PI) / 180;
  return Ops.cos(halfRad);
}

export function normalizeDirection(
  x: number,
  y: number,
  fallbackX: number,
  fallbackY: number,
): Vec2.Vec2 {
  return Vec2.normalizeOr({ x, y }, { x: fallbackX, y: fallbackY });
}

export function buildFreshPlayerDraft(tuning: ReadonlyGameTuning) {
  const spawn = getZoneDef('village').playerSpawn;
  const startTransform = {
    x: spawn.x,
    y: spawn.y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
  };
  return Game.Command.spawn(
    [PlayerTag, {}],
    [Transform2D.Transform2D, startTransform],
    [Transform2D.PreviousTransform2D, startTransform],
    [ActorRenderable, { kind: 'player' }],
    [
      ActorVisual,
      {
        facingX: 0,
        facingY: 1,
        moving: false,
        flashUntil: null,
        attackArcSeq: 0,
      },
    ],
    [Collider, { radius: tuning.player.radius }],
    [Health, { current: tuning.player.baseMaxHp, max: tuning.player.baseMaxHp }],
    [
      PlayerStats,
      {
        level: 1,
        xp: 0,
        gold: 0,
        potions: tuning.player.basePotions,
        maxPotions: tuning.player.basePotions,
        bladeTier: 0,
        armorTier: 0,
        satchelTier: 0,
        attackSeq: 0,
        invulnUntil: null,
        dashCooldownUntil: null,
        parryCooldownUntil: null,
        potionCooldownUntil: null,
      },
    ],
    [PlayerCombatState, { _tag: 'idle' }],
  );
}

export function buildEnemyDraft(spawn: ZoneEnemySpawn, tuning: ReadonlyGameTuning) {
  const cfg = tuning.enemies[spawn.kind];
  const startTransform = {
    x: spawn.x,
    y: spawn.y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
  };
  return Game.Command.spawn(
    [EnemyTag, {}],
    [Transform2D.Transform2D, startTransform],
    [Transform2D.PreviousTransform2D, startTransform],
    [ActorRenderable, { kind: spawn.kind }],
    [
      ActorVisual,
      {
        facingX: 0,
        facingY: 1,
        moving: false,
        flashUntil: null,
        attackArcSeq: 0,
      },
    ],
    [Collider, { radius: cfg.radius }],
    [Health, { current: cfg.maxHp, max: cfg.maxHp }],
    [
      EnemyData,
      {
        spawnId: spawn.spawnId,
        kind: spawn.kind,
        homeX: spawn.x,
        homeY: spawn.y,
        lastHitAttackSeq: 0,
        phase: 1,
        patternIndex: 0,
        cooldownUntil: null,
      },
    ],
    [EnemyAiState, { _tag: 'idle' }],
  );
}
