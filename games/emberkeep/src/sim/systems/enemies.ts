import { Clock, Collide2, Command, Ops, Random, Vec2 } from 'brought/core';
import type { DefeatCause, ProjectileKind } from '../../data/schemas.ts';
import {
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
  ProjectileData,
  ProjectileRenderable,
  ProjectileTag,
  Rng,
  Time,
  ToastState,
  Transform2D,
  Tuning,
  WorldProgress,
  ZoneScope,
} from '../schema.ts';
import { getZoneWalls } from '../zones.ts';
import {
  applyXpGain,
  evaluateIncomingHit,
  getEnemyCombatProfile,
} from './combat.ts';

export function buildProjectileDraft(params: {
  readonly x: number;
  readonly y: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly speed: number;
  readonly radius: number;
  readonly damage: number;
  readonly kind: ProjectileKind;
  readonly sourceKind: DefeatCause;
  readonly lifeSec: number;
  readonly time: Clock.Time<60>;
}) {
  const vx = params.dirX * params.speed;
  const vy = params.dirY * params.speed;
  const rotation = Ops.atan2(vy, vx);
  const startTransform = {
    x: params.x,
    y: params.y,
    rotation,
    scaleX: 1,
    scaleY: 1,
  };
  return Game.Command.spawn(
    [ProjectileTag, {}],
    [Transform2D.Transform2D, startTransform],
    [Transform2D.PreviousTransform2D, startTransform],
    [ProjectileRenderable, { kind: params.kind, reflected: false }],
    [Collider, { radius: params.radius }],
    [
      ProjectileData,
      {
        vx,
        vy,
        damage: params.damage,
        friendly: false,
        expireAt: deadlineFromSec(params.time, params.lifeSec),
        sourceKind: params.sourceKind,
      },
    ],
  );
}

function getStandardEnemyTuning(
  kind: 'goblin' | 'archer' | 'skeleton' | 'sentinel',
  tuning: ReadonlyGameTuning,
) {
  return tuning.enemies[kind];
}

export const StepEnemyAI = Game.System(
  'Emberkeep/StepEnemyAI',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      progress: Game.System.readResource(WorldProgress),
    },
    events: {
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      players: Game.Query({
        selection: {
          transform: Game.Query.read(Transform2D.Transform2D),
        },
        with: [PlayerTag],
      }),
      enemies: Game.Query({
        selection: {
          transform: Game.Query.write(Transform2D.Transform2D),
          visual: Game.Query.write(ActorVisual),
          collider: Game.Query.read(Collider),
          health: Game.Query.read(Health),
          data: Game.Query.write(EnemyData),
          ai: Game.Query.write(EnemyAiState),
        },
        with: [EnemyTag],
      }),
    },
    commands: Command.allow(
      Command.spawns(
        ProjectileTag,
        Transform2D.Transform2D,
        Transform2D.PreviousTransform2D,
        ProjectileRenderable,
        Collider,
        ProjectileData,
      ),
    ),
  },
  ({ resources, events, queries, commands }) => {
    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const progress = resources.progress.get();
    const dt = time.dt;

    let playerPos: Vec2.Vec2 | null = null;
    for (const { count, transform } of queries.players.each()) {
      if (count > 0) {
        const pt = transform[0]!;
        playerPos = { x: pt.x, y: pt.y };
        break;
      }
    }
    if (playerPos === null) {
      return;
    }

    const targetPos = playerPos;
    const walls = getZoneWalls(progress.zoneId, {
      cryptGateUnlocked: progress.cryptGateUnlocked,
      bossDefeated: progress.bossDefeated,
    });

    queries.enemies.eachById((batch, i) => {
      const eHealth = batch.health[i]!;
      if (eHealth.current <= 0) {
        return;
      }

      const eTransform = batch.transform[i]!;
      const eVisual = batch.visual[i]!;
      const eRadius = batch.collider[i]!.radius;
      const eData = batch.data[i]!;
      const aiState = batch.ai.get(i);
      const ePos: Vec2.Vec2 = { x: eTransform.x, y: eTransform.y };

      const dist = Vec2.distance(ePos, targetPos);
      const toPlayer = normalizeDirection(
        targetPos.x - ePos.x,
        targetPos.y - ePos.y,
        eVisual.facingX,
        eVisual.facingY,
      );

      let nextX = ePos.x;
      let nextY = ePos.y;
      let facingX = eVisual.facingX;
      let facingY = eVisual.facingY;
      let moving = false;

      // Two-phase Dark Warden boss AI
      if (eData.kind === 'warden') {
        const w = tuning.enemies.warden;
        const isPhase2 = eData.phase >= 2;
        const speed = isPhase2 ? w.moveSpeed * w.phase2SpeedFactor : w.moveSpeed;
        const recoverSec = isPhase2 ? w.recoverSecP2 : w.recoverSecP1;
        const rangedCooldownSec = isPhase2 ? 1.15 : 1.65;

        if (aiState._tag === 'staggered') {
          if (Clock.reached(time, aiState.endStep)) {
            const tr = batch.ai.transition(i, { from: 'staggered', to: 'chase' });
            if (!tr.ok) {
              // ignored
            }
          }
        } else if (aiState._tag === 'recover') {
          facingX = toPlayer.x;
          facingY = toPlayer.y;
          if (Clock.reached(time, aiState.endStep)) {
            const tr = batch.ai.transition(i, { from: 'recover', to: 'chase' });
            if (!tr.ok) {
              // ignored
            }
          }
        } else if (aiState._tag === 'windup') {
          facingX = aiState.dirX;
          facingY = aiState.dirY;
          if (Clock.reached(time, aiState.endStep)) {
            if (aiState.attackKind === 'warden_volley') {
              const count = isPhase2 ? w.volleyCountP2 : w.volleyCountP1;
              const spreadRad = (w.volleySpreadDeg * Math.PI) / 180;
              const baseAngle = Ops.atan2(aiState.dirY, aiState.dirX);
              for (let b = 0; b < count; b++) {
                const tFrac = count > 1 ? b / (count - 1) - 0.5 : 0;
                const angle = baseAngle + tFrac * spreadRad;
                const bx = Ops.cos(angle);
                const by = Ops.sin(angle);
                commands.spawnIn(
                  ZoneScope,
                  buildProjectileDraft({
                    x: ePos.x + bx * (eRadius + 5),
                    y: ePos.y + by * (eRadius + 5),
                    dirX: bx,
                    dirY: by,
                    speed: tuning.projectiles.shadowBoltSpeed,
                    radius: tuning.projectiles.shadowBoltRadius,
                    damage: w.volleyDamage,
                    kind: 'shadow_bolt',
                    sourceKind: 'shadow_bolt',
                    lifeSec: tuning.projectiles.shadowBoltLifeSec,
                    time,
                  }),
                );
              }
              events.feedback.emit({
                _tag: 'projectile_fired',
                x: ePos.x,
                y: ePos.y,
                kind: 'shadow_bolt',
              });
              const tr = batch.ai.transition(i, {
                from: 'windup',
                to: 'active',
                data: {
                  endStep: deadlineFromSec(time, 0.1),
                  attackKind: 'warden_volley',
                  dirX: aiState.dirX,
                  dirY: aiState.dirY,
                  hasStruck: true,
                },
              });
              if (!tr.ok) {
                // ignored
              }
            } else if (aiState.attackKind === 'warden_charge') {
              const tr = batch.ai.transition(i, {
                from: 'windup',
                to: 'active',
                data: {
                  endStep: deadlineFromSec(time, w.chargeActiveSec),
                  attackKind: 'warden_charge',
                  dirX: aiState.dirX,
                  dirY: aiState.dirY,
                  hasStruck: false,
                },
              });
              if (!tr.ok) {
                // ignored
              }
            } else {
              const tr = batch.ai.transition(i, {
                from: 'windup',
                to: 'active',
                data: {
                  endStep: deadlineFromSec(time, w.cleaveActiveSec),
                  attackKind: 'warden_cleave',
                  dirX: aiState.dirX,
                  dirY: aiState.dirY,
                  hasStruck: false,
                },
              });
              if (!tr.ok) {
                // ignored
              }
            }
          }
        } else if (aiState._tag === 'active') {
          facingX = aiState.dirX;
          facingY = aiState.dirY;
          if (aiState.attackKind === 'warden_charge') {
            const moved = Collide2.moveCircle(
              ePos,
              { x: aiState.dirX * w.chargeSpeed * dt, y: aiState.dirY * w.chargeSpeed * dt },
              eRadius,
              { boxes: walls },
            );
            nextX = moved.position.x;
            nextY = moved.position.y;
            moving = true;
            if (moved.blocked || Clock.reached(time, aiState.endStep)) {
              const tr = batch.ai.transition(i, {
                from: 'active',
                to: 'recover',
                data: { endStep: deadlineFromSec(time, w.chargeRecoverSec) },
              });
              if (!tr.ok) {
                // ignored
              }
            }
          } else {
            if (aiState.attackKind === 'warden_cleave') {
              const lunge = Collide2.moveCircle(
                ePos,
                { x: aiState.dirX * speed * 0.55 * dt, y: aiState.dirY * speed * 0.55 * dt },
                eRadius,
                { boxes: walls },
              );
              nextX = lunge.position.x;
              nextY = lunge.position.y;
              moving = true;
            }
            if (Clock.reached(time, aiState.endStep)) {
              const tr = batch.ai.transition(i, {
                from: 'active',
                to: 'recover',
                data: { endStep: deadlineFromSec(time, recoverSec) },
              });
              if (!tr.ok) {
                // ignored
              }
            }
          }
        } else if (aiState._tag === 'idle') {
          if (dist <= w.aggroRange) {
            const tr = batch.ai.transition(i, { from: 'idle', to: 'chase' });
            if (!tr.ok) {
              // ignored
            }
          }
        } else if (aiState._tag === 'chase') {
          facingX = toPlayer.x;
          facingY = toPlayer.y;
          const rangedReady =
            eData.cooldownUntil === null || Clock.reached(time, eData.cooldownUntil);

          if (dist <= w.cleaveRange) {
            const cleaveWindup = isPhase2 ? w.cleaveWindupSec * 0.85 : w.cleaveWindupSec;
            const tr = batch.ai.transition(i, {
              from: 'chase',
              to: 'windup',
              data: {
                startStep: time.step,
                endStep: deadlineFromSec(time, cleaveWindup),
                attackKind: 'warden_cleave',
                dirX: toPlayer.x,
                dirY: toPlayer.y,
                targetX: targetPos.x,
                targetY: targetPos.y,
              },
            });
            if (!tr.ok) {
              // ignored
            }
          } else if (rangedReady) {
            const useCharge = isPhase2 && eData.patternIndex % 2 === 0;
            if (useCharge) {
              const chargeDist = w.chargeSpeed * w.chargeActiveSec;
              const tr = batch.ai.transition(i, {
                from: 'chase',
                to: 'windup',
                data: {
                  startStep: time.step,
                  endStep: deadlineFromSec(time, w.chargeWindupSec),
                  attackKind: 'warden_charge',
                  dirX: toPlayer.x,
                  dirY: toPlayer.y,
                  targetX: ePos.x + toPlayer.x * chargeDist,
                  targetY: ePos.y + toPlayer.y * chargeDist,
                },
              });
              if (tr.ok) {
                batch.data[i] = {
                  ...eData,
                  patternIndex: eData.patternIndex + 1,
                  cooldownUntil: deadlineFromSec(time, rangedCooldownSec + w.chargeWindupSec + w.chargeActiveSec),
                };
              }
            } else {
              const volleyWindup = isPhase2 ? w.volleyWindupSec * 0.85 : w.volleyWindupSec;
              const tr = batch.ai.transition(i, {
                from: 'chase',
                to: 'windup',
                data: {
                  startStep: time.step,
                  endStep: deadlineFromSec(time, volleyWindup),
                  attackKind: 'warden_volley',
                  dirX: toPlayer.x,
                  dirY: toPlayer.y,
                  targetX: targetPos.x,
                  targetY: targetPos.y,
                },
              });
              if (tr.ok) {
                batch.data[i] = {
                  ...eData,
                  patternIndex: eData.patternIndex + 1,
                  cooldownUntil: deadlineFromSec(time, rangedCooldownSec + volleyWindup),
                };
              }
            }
          } else {
            const moved = Collide2.moveCircle(
              ePos,
              { x: toPlayer.x * speed * dt, y: toPlayer.y * speed * dt },
              eRadius,
              { boxes: walls },
            );
            nextX = moved.position.x;
            nextY = moved.position.y;
            moving =
              Math.abs(nextX - ePos.x) > 0.01 || Math.abs(nextY - ePos.y) > 0.01;
          }
        }

        if (nextX !== eTransform.x || nextY !== eTransform.y) {
          batch.transform[i] = { ...eTransform, x: nextX, y: nextY };
        }
        batch.visual[i] = { ...eVisual, facingX, facingY, moving };
        return;
      }

      const cfg = getStandardEnemyTuning(eData.kind, tuning);
      const isArcher = eData.kind === 'archer';

      if (aiState._tag === 'staggered') {
        if (Clock.reached(time, aiState.endStep)) {
          const tr = batch.ai.transition(i, { from: 'staggered', to: 'chase' });
          if (!tr.ok) {
            // ignored
          }
        }
      } else if (aiState._tag === 'recover') {
        facingX = toPlayer.x;
        facingY = toPlayer.y;
        if (Clock.reached(time, aiState.endStep)) {
          const tr = batch.ai.transition(i, { from: 'recover', to: 'chase' });
          if (!tr.ok) {
            // ignored
          }
        }
      } else if (aiState._tag === 'windup') {
        facingX = aiState.dirX;
        facingY = aiState.dirY;
        if (Clock.reached(time, aiState.endStep)) {
          if (aiState.attackKind === 'arrow') {
            commands.spawnIn(
              ZoneScope,
              buildProjectileDraft({
                x: ePos.x + aiState.dirX * (eRadius + 4),
                y: ePos.y + aiState.dirY * (eRadius + 4),
                dirX: aiState.dirX,
                dirY: aiState.dirY,
                speed: tuning.projectiles.arrowSpeed,
                radius: tuning.projectiles.arrowRadius,
                damage: cfg.damage,
                kind: 'arrow',
                sourceKind: 'arrow',
                lifeSec: tuning.projectiles.arrowLifeSec,
                time,
              }),
            );
            events.feedback.emit({
              _tag: 'projectile_fired',
              x: ePos.x,
              y: ePos.y,
              kind: 'arrow',
            });
            const tr = batch.ai.transition(i, {
              from: 'windup',
              to: 'active',
              data: {
                endStep: deadlineFromSec(time, cfg.activeSec),
                attackKind: 'arrow',
                dirX: aiState.dirX,
                dirY: aiState.dirY,
                hasStruck: true,
              },
            });
            if (!tr.ok) {
              // ignored
            }
          } else {
            const tr = batch.ai.transition(i, {
              from: 'windup',
              to: 'active',
              data: {
                endStep: deadlineFromSec(time, cfg.activeSec),
                attackKind: 'melee',
                dirX: aiState.dirX,
                dirY: aiState.dirY,
                hasStruck: false,
              },
            });
            if (!tr.ok) {
              // ignored
            }
          }
        }
      } else if (aiState._tag === 'active') {
        facingX = aiState.dirX;
        facingY = aiState.dirY;
        if (aiState.attackKind === 'melee') {
          const lunge = Collide2.moveCircle(
            ePos,
            { x: aiState.dirX * cfg.moveSpeed * 0.65 * dt, y: aiState.dirY * cfg.moveSpeed * 0.65 * dt },
            eRadius,
            { boxes: walls },
          );
          nextX = lunge.position.x;
          nextY = lunge.position.y;
          moving = true;
        }
        if (Clock.reached(time, aiState.endStep)) {
          const tr = batch.ai.transition(i, {
            from: 'active',
            to: 'recover',
            data: { endStep: deadlineFromSec(time, cfg.recoverSec) },
          });
          if (!tr.ok) {
            // ignored
          }
        }
      } else if (aiState._tag === 'idle') {
        if (dist <= cfg.aggroRange) {
          const tr = batch.ai.transition(i, { from: 'idle', to: 'chase' });
          if (!tr.ok) {
            // ignored
          }
        }
      } else if (aiState._tag === 'chase') {
        facingX = toPlayer.x;
        facingY = toPlayer.y;
        if (dist > cfg.aggroRange * 1.5) {
          const tr = batch.ai.transition(i, { from: 'chase', to: 'idle' });
          if (!tr.ok) {
            // ignored
          }
        } else if (isArcher) {
          const archerCfg = tuning.enemies.archer;
          const hasLos =
            Collide2.sweepCircle(ePos, Vec2.subtract(targetPos, ePos), 0, { boxes: walls }) ===
            undefined;
          const ready =
            eData.cooldownUntil === null || Clock.reached(time, eData.cooldownUntil);

          if (dist <= archerCfg.attackRange && hasLos && ready) {
            const tr = batch.ai.transition(i, {
              from: 'chase',
              to: 'windup',
              data: {
                startStep: time.step,
                endStep: deadlineFromSec(time, archerCfg.windupSec),
                attackKind: 'arrow',
                dirX: toPlayer.x,
                dirY: toPlayer.y,
                targetX: targetPos.x,
                targetY: targetPos.y,
              },
            });
            if (!tr.ok) {
              // ignored
            }
          } else {
            let moveDirX = 0;
            let moveDirY = 0;
            if (dist < archerCfg.preferredDist * 0.72) {
              moveDirX = -toPlayer.x;
              moveDirY = -toPlayer.y;
            } else if (dist > archerCfg.preferredDist * 1.15 || !hasLos) {
              moveDirX = toPlayer.x;
              moveDirY = toPlayer.y;
            }
            if (moveDirX !== 0 || moveDirY !== 0) {
              const moved = Collide2.moveCircle(
                ePos,
                { x: moveDirX * archerCfg.moveSpeed * dt, y: moveDirY * archerCfg.moveSpeed * dt },
                eRadius,
                { boxes: walls },
              );
              nextX = moved.position.x;
              nextY = moved.position.y;
              moving =
                Math.abs(nextX - ePos.x) > 0.01 || Math.abs(nextY - ePos.y) > 0.01;
            }
          }
        } else {
          const ready =
            eData.cooldownUntil === null || Clock.reached(time, eData.cooldownUntil);
          if (dist <= cfg.attackRange && ready) {
            const tr = batch.ai.transition(i, {
              from: 'chase',
              to: 'windup',
              data: {
                startStep: time.step,
                endStep: deadlineFromSec(time, cfg.windupSec),
                attackKind: 'melee',
                dirX: toPlayer.x,
                dirY: toPlayer.y,
                targetX: targetPos.x,
                targetY: targetPos.y,
              },
            });
            if (!tr.ok) {
              // ignored
            }
          } else {
            const moved = Collide2.moveCircle(
              ePos,
              { x: toPlayer.x * cfg.moveSpeed * dt, y: toPlayer.y * cfg.moveSpeed * dt },
              eRadius,
              { boxes: walls },
            );
            nextX = moved.position.x;
            nextY = moved.position.y;
            moving =
              Math.abs(nextX - ePos.x) > 0.01 || Math.abs(nextY - ePos.y) > 0.01;
          }
        }
      }

      if (nextX !== eTransform.x || nextY !== eTransform.y) {
        batch.transform[i] = { ...eTransform, x: nextX, y: nextY };
      }
      batch.visual[i] = {
        ...eVisual,
        facingX,
        facingY,
        moving,
      };
    });
  },
);

export const StepProjectiles = Game.System(
  'Emberkeep/StepProjectiles',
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
          transform: Game.Query.read(Transform2D.Transform2D),
          visual: Game.Query.write(ActorVisual),
          collider: Game.Query.read(Collider),
          health: Game.Query.write(Health),
          data: Game.Query.write(EnemyData),
        },
        with: [EnemyTag],
      }),
      projectiles: Game.Query({
        selection: {
          transform: Game.Query.write(Transform2D.Transform2D),
          collider: Game.Query.read(Collider),
          renderable: Game.Query.write(ProjectileRenderable),
          data: Game.Query.write(ProjectileData),
        },
        with: [ProjectileTag],
      }),
    },
    commands: Command.allow(Command.despawns(ProjectileTag, EnemyTag)),
  },
  ({ resources, nextMachines, events, queries, commands }) => {
    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const progress = resources.progress.get();
    const dt = time.dt;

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

    const walls = getZoneWalls(progress.zoneId, {
      cryptGateUnlocked: progress.cryptGateUnlocked,
      bossDefeated: progress.bossDefeated,
    });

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
    const rng = Random.draw(resources.rng);

    queries.projectiles.eachById((batch, i) => {
      const entity = batch.entities[i]!;
      const pData = batch.data[i]!;
      const pRender = batch.renderable[i]!;
      const t = batch.transform[i]!;
      const radius = batch.collider[i]!.radius;

      if (Clock.reached(time, pData.expireAt)) {
        commands.despawn(entity);
        return;
      }

      const pos: Vec2.Vec2 = { x: t.x, y: t.y };
      const delta: Vec2.Vec2 = { x: pData.vx * dt, y: pData.vy * dt };

      // Swept collision against static walls
      const wallHit = Collide2.sweepCircle(pos, delta, radius, { boxes: walls });
      if (wallHit !== undefined) {
        commands.despawn(entity);
        return;
      }

      const nextPos: Vec2.Vec2 = { x: pos.x + delta.x, y: pos.y + delta.y };

      if (!pData.friendly) {
        // Hostile projectile vs player
        const touchesPlayer =
          pHealth.current > 0 &&
          (Collide2.sweepCircleCircle(pos, delta, radius, playerPos, pRadius) !== undefined ||
            Collide2.overlapsCircleCircle(nextPos, radius, playerPos, pRadius));

        if (touchesPlayer) {
          const hit = evaluateIncomingHit({
            playerPos,
            attackerPos: pos,
            rawDamage: pData.damage,
            isProjectile: true,
            isHeavy: pData.sourceKind === 'shadow_bolt',
            armorTier: pStats.armorTier,
            invulnUntil: pStats.invulnUntil,
            combatState: pCombat,
            time,
            tuning,
          });

          if (hit.outcome === 'parry') {
            const mult = tuning.projectiles.reflectedSpeedMultiplier;
            const dmgMult = tuning.projectiles.reflectedDamageMultiplier;
            const newVx = -pData.vx * mult;
            const newVy = -pData.vy * mult;
            const newDmg = Math.max(1, Math.round(pData.damage * dmgMult));

            batch.data[i] = {
              ...pData,
              vx: newVx,
              vy: newVy,
              damage: newDmg,
              friendly: true,
              expireAt: deadlineFromSec(time, tuning.projectiles.arrowLifeSec),
            };
            batch.renderable[i] = {
              kind: pRender.kind,
              reflected: true,
            };
            batch.transform[i] = {
              ...t,
              x: pos.x + newVx * dt,
              y: pos.y + newVy * dt,
              rotation: Ops.atan2(newVy, newVx),
            };

            parriesDelta += 1;
            const xpResult = applyXpGain(
              pStats.level,
              pStats.xp,
              pHealth.current,
              pHealth.max,
              tuning.player.parryBonusXp,
              tuning,
            );
            pStats = { ...pStats, level: xpResult.level, xp: xpResult.xp };
            pHealth = { current: xpResult.hp, max: xpResult.maxHp };
            events.feedback.emit({
              _tag: 'shield_parry',
              x: playerPos.x,
              y: playerPos.y,
              reflected: true,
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
            events.feedback.emit({
              _tag: 'shield_block',
              x: playerPos.x,
              y: playerPos.y,
              blockedDamage: Math.max(0, pData.damage - hit.damage),
            });
            commands.despawn(entity);
            if (pHealth.current <= 0 && playerDiedCause === null) {
              playerDiedCause = pData.sourceKind;
            }
            return;
          }

          if (hit.outcome === 'hit') {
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
            const pushDir = normalizeDirection(pData.vx, pData.vy, 0, 1);
            const hurtData = {
              endStep: deadlineFromSec(time, tuning.player.hurtDurationSec),
              knockX: pushDir.x * tuning.enemies.archer.knockback,
              knockY: pushDir.y * tuning.enemies.archer.knockback,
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
              cause: pData.sourceKind,
            });
            commands.despawn(entity);
            if (pHealth.current <= 0 && playerDiedCause === null) {
              playerDiedCause = pData.sourceKind;
            }
            return;
          }
          // invuln: projectile flies past player without hurting
        }
      } else {
        // Reflected friendly projectile vs enemies
        let hitEnemy = false;
        queries.enemies.eachById((eBatch, j) => {
          if (hitEnemy) return;
          const eHealth = eBatch.health[j]!;
          if (eHealth.current <= 0) return;
          const eTransform = eBatch.transform[j]!;
          const eRadius = eBatch.collider[j]!.radius;
          const ePos: Vec2.Vec2 = { x: eTransform.x, y: eTransform.y };

          const touches =
            Collide2.sweepCircleCircle(pos, delta, radius, ePos, eRadius) !== undefined ||
            Collide2.overlapsCircleCircle(nextPos, radius, ePos, eRadius);
          if (!touches) return;

          hitEnemy = true;
          const eData = eBatch.data[j]!;
          const newHp = Math.max(0, eHealth.current - pData.damage);
          const isBoss = eData.kind === 'warden';

          eBatch.health[j] = { current: newHp, max: eHealth.max };
          eBatch.visual[j] = {
            ...eBatch.visual[j]!,
            flashUntil: deadlineFromSec(time, tuning.juice.hitFlashSec),
          };

          let nextPhase = eData.phase;
          if (
            isBoss &&
            eData.phase === 1 &&
            newHp > 0 &&
            newHp <= Math.floor(eHealth.max * tuning.enemies.warden.phase2HpRatio)
          ) {
            nextPhase = 2;
            events.feedback.emit({ _tag: 'boss_phase2', x: ePos.x, y: ePos.y });
            resources.toast.set({
              code: 'boss_phase2',
              amount: 0,
              expireAt: deadlineFromSec(time, 2.4),
            });
          }
          if (nextPhase !== eData.phase) {
            eBatch.data[j] = { ...eData, phase: nextPhase };
          }

          events.feedback.emit({
            _tag: 'attack_hit',
            x: ePos.x,
            y: ePos.y,
            damage: pData.damage,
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
            pHealth = { current: xpResult.hp, max: xpResult.maxHp };
            goldCollectedDelta += goldDrop;
            enemiesSlainDelta += 1;

            if (!nextDefeatedSpawns.includes(eData.spawnId)) {
              nextDefeatedSpawns = [...nextDefeatedSpawns, eData.spawnId];
            }

            events.feedback.emit({
              _tag: 'enemy_defeated',
              x: ePos.x,
              y: ePos.y,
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
            commands.despawn(eBatch.entities[j]!);

            if (isBoss) {
              bossJustDefeated = true;
              events.feedback.emit({ _tag: 'victory', x: ePos.x, y: ePos.y });
              const winRes = nextMachines.flow.transition({ from: 'Playing', to: 'Won' });
              if (!winRes.ok) {
                // ignored
              }
            }
          }
        });

        if (hitEnemy) {
          commands.despawn(entity);
          return;
        }
      }

      batch.transform[i] = {
        ...t,
        x: nextPos.x,
        y: nextPos.y,
      };
    });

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
        // ignored
      }
    }
  },
);
