import { Clock, Collide2, Command, Random, Vec2 } from 'brought/core';
import type { DefeatCause, EnemyKind } from '../../data/schemas.ts';
import {
  computeCosHalfAngle,
  computePlayerArmor,
  computePlayerAttack,
  deadlineFromSec,
  normalizeDirection,
  type ReadonlyGameTuning,
} from '../helpers.ts';
import {
  ActorVisual,
  Collider,
  EnemyAiState,
  EnemyData,
  EnemyTag,
  FeedbackEvent,
  Game,
  GameFlow,
  Health,
  PlayerCombatState,
  PlayerStats,
  PlayerTag,
  Rng,
  Time,
  ToastState,
  Transform2D,
  Tuning,
  WorldProgress,
} from '../schema.ts';
import { getZoneWalls } from '../zones.ts';

export type IncomingHitOutcome =
  | { readonly outcome: 'invuln'; readonly damage: 0 }
  | { readonly outcome: 'parry'; readonly damage: 0 }
  | { readonly outcome: 'block'; readonly damage: number }
  | { readonly outcome: 'hit'; readonly damage: number };

export function evaluateIncomingHit(params: {
  readonly playerPos: Vec2.Vec2;
  readonly attackerPos: Vec2.Vec2;
  readonly rawDamage: number;
  readonly isProjectile: boolean;
  readonly isHeavy: boolean;
  readonly armorTier: number;
  readonly invulnUntil: Clock.Deadline<60> | null;
  readonly combatState:
    | { readonly _tag: 'idle' }
    | { readonly _tag: 'windup' }
    | { readonly _tag: 'active' }
    | { readonly _tag: 'recover' }
    | { readonly _tag: 'dashing' }
    | { readonly _tag: 'hurt' }
    | {
        readonly _tag: 'guarding';
        readonly parryUntil: Clock.Deadline<60> | null;
        readonly dirX: number;
        readonly dirY: number;
      };
  readonly time: Clock.Time<60>;
  readonly tuning: ReadonlyGameTuning;
}): IncomingHitOutcome {
  const {
    playerPos,
    attackerPos,
    rawDamage,
    isProjectile,
    isHeavy,
    armorTier,
    invulnUntil,
    combatState,
    time,
    tuning,
  } = params;

  if (combatState._tag === 'dashing') {
    return { outcome: 'invuln', damage: 0 };
  }
  if (invulnUntil !== null && !Clock.reached(time, invulnUntil)) {
    return { outcome: 'invuln', damage: 0 };
  }

  if (combatState._tag === 'guarding') {
    const toAttacker = normalizeDirection(
      attackerPos.x - playerPos.x,
      attackerPos.y - playerPos.y,
      combatState.dirX,
      combatState.dirY,
    );
    const guardDot = toAttacker.x * combatState.dirX + toAttacker.y * combatState.dirY;
    const cosHalfGuard = computeCosHalfAngle(tuning.player.guardArcDeg);
    if (guardDot >= cosHalfGuard) {
      if (combatState.parryUntil !== null && !Clock.reached(time, combatState.parryUntil)) {
        return { outcome: 'parry', damage: 0 };
      }
      if (isProjectile && !isHeavy) {
        return { outcome: 'block', damage: 0 };
      }
      const reduced = Math.floor(rawDamage * tuning.player.guardDamageMultiplier);
      const guardedDamage = isHeavy ? Math.max(1, reduced) : Math.max(0, reduced);
      return { outcome: 'block', damage: guardedDamage };
    }
  }

  const armor = computePlayerArmor(armorTier, tuning);
  const finalDamage = Math.max(1, rawDamage - armor);
  return { outcome: 'hit', damage: finalDamage };
}

export function isTargetInArc(
  origin: Vec2.Vec2,
  dirX: number,
  dirY: number,
  range: number,
  arcDeg: number,
  targetPos: Vec2.Vec2,
  targetRadius: number,
): boolean {
  const dx = targetPos.x - origin.x;
  const dy = targetPos.y - origin.y;
  const dist = Vec2.length({ x: dx, y: dy });
  if (dist > range + targetRadius) {
    return false;
  }
  if (dist < 0.001) {
    return true;
  }
  const dot = (dx * dirX + dy * dirY) / dist;
  return dot >= computeCosHalfAngle(arcDeg);
}

export interface XpGainResult {
  readonly level: number;
  readonly xp: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly levelsGained: number;
}

export function applyXpGain(
  currentLevel: number,
  currentXp: number,
  currentHp: number,
  currentMaxHp: number,
  gainedXp: number,
  tuning: ReadonlyGameTuning,
): XpGainResult {
  let level = currentLevel;
  const xp = currentXp + gainedXp;
  let hp = currentHp;
  let maxHp = currentMaxHp;
  let levelsGained = 0;

  const thresholds = tuning.progression.xpThresholds;
  while (level < thresholds.length && xp >= thresholds[level]!) {
    level += 1;
    levelsGained += 1;
    maxHp += tuning.progression.hpPerLevel;
    hp = Math.min(maxHp, hp + tuning.progression.healOnLevel);
  }

  return { level, xp, hp, maxHp, levelsGained };
}

export function getEnemyCombatProfile(
  kind: EnemyKind,
  tuning: ReadonlyGameTuning,
): {
  readonly attackRange: number;
  readonly damage: number;
  readonly knockback: number;
  readonly xp: number;
  readonly goldMin: number;
  readonly goldMax: number;
  readonly isHeavy: boolean;
} {
  if (kind === 'warden') {
    const w = tuning.enemies.warden;
    return {
      attackRange: w.cleaveRange,
      damage: w.cleaveDamage,
      knockback: w.knockback,
      xp: w.xp,
      goldMin: w.goldMin,
      goldMax: w.goldMax,
      isHeavy: true,
    };
  }
  const e = tuning.enemies[kind];
  return {
    attackRange: e.attackRange,
    damage: e.damage,
    knockback: e.knockback,
    xp: e.xp,
    goldMin: e.goldMin,
    goldMax: e.goldMax,
    isHeavy: kind === 'sentinel',
  };
}

export const ResolveCombatHits = Game.System(
  'Emberkeep/ResolveCombatHits',
  {
    resources: {
      time: Game.System.readResource(Time),
      rng: Game.System.writeResource(Rng),
      tuning: Game.System.readResource(Tuning),
      progress: Game.System.writeResource(WorldProgress),
      toast: Game.System.writeResource(ToastState),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
    },
    events: {
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      players: Game.Query({
        selection: {
          transform: Game.Query.read(Transform2D.Transform2D),
          visual: Game.Query.write(ActorVisual),
          collider: Game.Query.read(Collider),
          health: Game.Query.write(Health),
          stats: Game.Query.write(PlayerStats),
          combat: Game.Query.write(PlayerCombatState),
        },
        with: [PlayerTag],
      }),
      enemies: Game.Query({
        selection: {
          transform: Game.Query.write(Transform2D.Transform2D),
          visual: Game.Query.write(ActorVisual),
          collider: Game.Query.read(Collider),
          health: Game.Query.write(Health),
          data: Game.Query.write(EnemyData),
          ai: Game.Query.write(EnemyAiState),
        },
        with: [EnemyTag],
      }),
    },
    commands: Command.allow(Command.despawns(EnemyTag)),
  },
  ({ resources, nextMachines, events, queries, commands }) => {
    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const progress = resources.progress.get();
    const walls = getZoneWalls(progress.zoneId, {
      cryptGateUnlocked: progress.cryptGateUnlocked,
      bossDefeated: progress.bossDefeated,
    });

    // Extract single player batch slot reference
    let playerBatchRef: ReturnType<typeof queries.players.each>[number] | null = null;
    for (const batch of queries.players.each()) {
      if (batch.count > 0) {
        playerBatchRef = batch;
        break;
      }
    }
    if (playerBatchRef === null) {
      return;
    }

    const pTransform = playerBatchRef.transform[0]!;
    let pVisual = playerBatchRef.visual[0]!;
    const pRadius = playerBatchRef.collider[0]!.radius;
    let pHealth = playerBatchRef.health[0]!;
    let pStats = playerBatchRef.stats[0]!;
    let pCombat = playerBatchRef.combat.get(0);

    const playerPos: Vec2.Vec2 = { x: pTransform.x, y: pTransform.y };

    let nextDefeatedSpawns: readonly string[] = progress.defeatedSpawnIds;
    let enemiesSlainDelta = 0;
    let parriesDelta = 0;
    let goldCollectedDelta = 0;
    let bossJustDefeated = false;
    let playerDiedCause: DefeatCause | null = null;

    // 1. Player active sword slash vs enemies (deterministic entity-ID order for Random gold draws)
    if (pCombat._tag === 'active') {
      const slashDirX = pCombat.dirX;
      const slashDirY = pCombat.dirY;
      const slashSeq = pCombat.attackSeq;
      const attackDamage = computePlayerAttack(pStats.level, pStats.bladeTier, tuning);
      const rng = Random.draw(resources.rng);

      queries.enemies.eachById((batch, i) => {
        const eData = batch.data[i]!;
        if (eData.lastHitAttackSeq === slashSeq) {
          return;
        }
        const eHealth = batch.health[i]!;
        if (eHealth.current <= 0) {
          return;
        }
        const eTransform = batch.transform[i]!;
        const eRadius = batch.collider[i]!.radius;
        const ePos: Vec2.Vec2 = { x: eTransform.x, y: eTransform.y };

        if (
          !isTargetInArc(
            playerPos,
            slashDirX,
            slashDirY,
            tuning.player.swordRange,
            tuning.player.swordArcDeg,
            ePos,
            eRadius,
          )
        ) {
          return;
        }

        const newHp = Math.max(0, eHealth.current - attackDamage);
        const isBoss = eData.kind === 'warden';
        const kbFactor = isBoss ? 0.25 : eData.kind === 'sentinel' ? 0.45 : 1;
        const pushDir = normalizeDirection(
          ePos.x - playerPos.x,
          ePos.y - playerPos.y,
          slashDirX,
          slashDirY,
        );
        const knockDist = tuning.player.swordKnockback * time.dt * 2.5 * kbFactor;
        const pushed = Collide2.moveCircle(
          ePos,
          { x: pushDir.x * knockDist, y: pushDir.y * knockDist },
          eRadius,
          { boxes: walls },
        );

        batch.transform[i] = {
          ...eTransform,
          x: pushed.position.x,
          y: pushed.position.y,
        };
        const eVisual = batch.visual[i]!;
        batch.visual[i] = {
          ...eVisual,
          flashUntil: deadlineFromSec(time, tuning.juice.hitFlashSec),
        };
        batch.health[i] = {
          current: newHp,
          max: eHealth.max,
        };

        let nextPhase = eData.phase;
        if (
          isBoss &&
          eData.phase === 1 &&
          newHp > 0 &&
          newHp <= Math.floor(eHealth.max * tuning.enemies.warden.phase2HpRatio)
        ) {
          nextPhase = 2;
          events.feedback.emit({
            _tag: 'boss_phase2',
            x: pushed.position.x,
            y: pushed.position.y,
          });
          resources.toast.set({
            code: 'boss_phase2',
            amount: 0,
            expireAt: deadlineFromSec(time, 2.4),
          });
        }

        batch.data[i] = {
          ...eData,
          lastHitAttackSeq: slashSeq,
          phase: nextPhase,
        };

        events.feedback.emit({
          _tag: 'attack_hit',
          x: pushed.position.x,
          y: pushed.position.y,
          damage: attackDamage,
          isBoss,
        });

        if (newHp <= 0) {
          const profile = getEnemyCombatProfile(eData.kind, tuning);
          const goldDrop =
            profile.goldMax > profile.goldMin
              ? rng.integer(profile.goldMin, profile.goldMax + 1)
              : profile.goldMin;

          const xpResult = applyXpGain(
            pStats.level,
            pStats.xp,
            pHealth.current,
            pHealth.max,
            profile.xp,
            tuning,
          );
          pStats = {
            ...pStats,
            level: xpResult.level,
            xp: xpResult.xp,
            gold: pStats.gold + goldDrop,
          };
          pHealth = {
            current: xpResult.hp,
            max: xpResult.maxHp,
          };
          goldCollectedDelta += goldDrop;
          enemiesSlainDelta += 1;

          if (!nextDefeatedSpawns.includes(eData.spawnId)) {
            nextDefeatedSpawns = [...nextDefeatedSpawns, eData.spawnId];
          }

          events.feedback.emit({
            _tag: 'enemy_defeated',
            x: pushed.position.x,
            y: pushed.position.y,
            kind: eData.kind,
            gold: goldDrop,
            xp: profile.xp,
          });

          if (xpResult.levelsGained > 0) {
            events.feedback.emit({
              _tag: 'level_up',
              x: playerPos.x,
              y: playerPos.y,
              level: xpResult.level,
            });
            resources.toast.set({
              code: 'level_up',
              amount: xpResult.level,
              expireAt: deadlineFromSec(time, 2.2),
            });
          }

          commands.despawn(batch.entities[i]!);

          if (isBoss) {
            bossJustDefeated = true;
            events.feedback.emit({
              _tag: 'victory',
              x: pushed.position.x,
              y: pushed.position.y,
            });
            const winRes = nextMachines.flow.transition({ from: 'Playing', to: 'Won' });
            if (!winRes.ok) {
              // already transitioning
            }
          }
        }
      });
    }

    // 2. Enemy active melee attacks vs player
    if (!bossJustDefeated && pHealth.current > 0) {
      queries.enemies.eachById((batch, i) => {
        if (playerDiedCause !== null || pHealth.current <= 0) {
          return;
        }
        const eHealth = batch.health[i]!;
        if (eHealth.current <= 0) {
          return;
        }
        const ai = batch.ai.get(i);
        if (ai._tag !== 'active' || ai.hasStruck) {
          return;
        }
        if (
          ai.attackKind !== 'melee' &&
          ai.attackKind !== 'warden_cleave' &&
          ai.attackKind !== 'warden_charge'
        ) {
          return;
        }

        const eTransform = batch.transform[i]!;
        const eRadius = batch.collider[i]!.radius;
        const eData = batch.data[i]!;
        const ePos: Vec2.Vec2 = { x: eTransform.x, y: eTransform.y };
        const profile = getEnemyCombatProfile(eData.kind, tuning);

        let connects = false;
        let rawDamage = profile.damage;
        if (ai.attackKind === 'melee') {
          connects = isTargetInArc(
            ePos,
            ai.dirX,
            ai.dirY,
            profile.attackRange + 4,
            125,
            playerPos,
            pRadius,
          );
        } else if (ai.attackKind === 'warden_cleave') {
          rawDamage = tuning.enemies.warden.cleaveDamage;
          connects = isTargetInArc(
            ePos,
            ai.dirX,
            ai.dirY,
            tuning.enemies.warden.cleaveRange,
            tuning.enemies.warden.cleaveArcDeg,
            playerPos,
            pRadius,
          );
        } else if (ai.attackKind === 'warden_charge') {
          rawDamage = tuning.enemies.warden.chargeDamage;
          connects = Collide2.overlapsCircleCircle(ePos, eRadius + 3, playerPos, pRadius);
        }

        if (!connects) {
          return;
        }

        const markRes = batch.ai.update(i, {
          state: 'active',
          data: (cur) => ({
            endStep: cur.endStep,
            attackKind: cur.attackKind,
            dirX: cur.dirX,
            dirY: cur.dirY,
            hasStruck: true,
          }),
        });
        if (!markRes.ok) {
          return;
        }

        const hit = evaluateIncomingHit({
          playerPos,
          attackerPos: ePos,
          rawDamage,
          isProjectile: false,
          isHeavy: profile.isHeavy,
          armorTier: pStats.armorTier,
          invulnUntil: pStats.invulnUntil,
          combatState: pCombat,
          time,
          tuning,
        });

        if (hit.outcome === 'invuln') {
          return;
        }

        if (hit.outcome === 'parry') {
          const staggerEnd = deadlineFromSec(time, tuning.player.parryStaggerSec);
          const staggerRes = batch.ai.transition(i, {
            from: 'active',
            to: 'staggered',
            data: { endStep: staggerEnd },
          });
          if (!staggerRes.ok) {
            // fallback ignored
          }
          parriesDelta += 1;
          const xpResult = applyXpGain(
            pStats.level,
            pStats.xp,
            pHealth.current,
            pHealth.max,
            tuning.player.parryBonusXp,
            tuning,
          );
          pStats = {
            ...pStats,
            level: xpResult.level,
            xp: xpResult.xp,
          };
          pHealth = {
            current: xpResult.hp,
            max: xpResult.maxHp,
          };
          events.feedback.emit({
            _tag: 'shield_parry',
            x: playerPos.x,
            y: playerPos.y,
            reflected: false,
          });
          if (xpResult.levelsGained > 0) {
            events.feedback.emit({
              _tag: 'level_up',
              x: playerPos.x,
              y: playerPos.y,
              level: xpResult.level,
            });
            resources.toast.set({
              code: 'level_up',
              amount: xpResult.level,
              expireAt: deadlineFromSec(time, 2.2),
            });
          }
          return;
        }

        if (hit.outcome === 'block') {
          pHealth = {
            current: Math.max(0, pHealth.current - hit.damage),
            max: pHealth.max,
          };
          pStats = {
            ...pStats,
            invulnUntil: deadlineFromSec(time, 0.2),
          };
          events.feedback.emit({
            _tag: 'shield_block',
            x: playerPos.x,
            y: playerPos.y,
            blockedDamage: Math.max(0, rawDamage - hit.damage),
          });
          if (pHealth.current <= 0) {
            playerDiedCause = eData.kind;
          }
          return;
        }

        // Direct hit
        pHealth = {
          current: Math.max(0, pHealth.current - hit.damage),
          max: pHealth.max,
        };
        pStats = {
          ...pStats,
          invulnUntil: deadlineFromSec(time, tuning.player.invulnAfterHitSec),
        };
        pVisual = {
          ...pVisual,
          flashUntil: deadlineFromSec(time, tuning.juice.hitFlashSec),
        };

        const away = normalizeDirection(
          playerPos.x - ePos.x,
          playerPos.y - ePos.y,
          ai.dirX,
          ai.dirY,
        );
        const hurtData = {
          endStep: deadlineFromSec(time, tuning.player.hurtDurationSec),
          knockX: away.x * profile.knockback,
          knockY: away.y * profile.knockback,
        };
        if (
          pCombat._tag === 'idle' ||
          pCombat._tag === 'windup' ||
          pCombat._tag === 'active' ||
          pCombat._tag === 'recover' ||
          pCombat._tag === 'guarding'
        ) {
          const hurtRes = playerBatchRef.combat.transition(0, {
            from: pCombat._tag,
            to: 'hurt',
            data: hurtData,
          });
          if (hurtRes.ok) {
            pCombat = playerBatchRef.combat.get(0);
          }
        }

        events.feedback.emit({
          _tag: 'player_damaged',
          x: playerPos.x,
          y: playerPos.y,
          damage: hit.damage,
          cause: eData.kind,
        });

        if (pHealth.current <= 0) {
          playerDiedCause = eData.kind;
        }
      });
    }

    // Write back updated player state & progress
    playerBatchRef.health[0] = pHealth;
    playerBatchRef.stats[0] = pStats;
    playerBatchRef.visual[0] = pVisual;

    if (
      enemiesSlainDelta > 0 ||
      parriesDelta > 0 ||
      goldCollectedDelta > 0 ||
      bossJustDefeated
    ) {
      resources.progress.update((p) => ({
        ...p,
        defeatedSpawnIds: [...nextDefeatedSpawns],
        enemiesSlain: p.enemiesSlain + enemiesSlainDelta,
        parriesLanded: p.parriesLanded + parriesDelta,
        goldCollected: p.goldCollected + goldCollectedDelta,
        bossDefeated: p.bossDefeated || bossJustDefeated,
      }));
    }

    if (playerDiedCause !== null) {
      events.feedback.emit({ _tag: 'defeat', cause: playerDiedCause });
      const loseRes = nextMachines.flow.transition({
        from: 'Playing',
        to: 'Lost',
        data: { cause: playerDiedCause },
      });
      if (!loseRes.ok) {
        // already transitioning
      }
    }
  },
);
