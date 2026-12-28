import { Clock, Collide2, Command, Vec2 } from 'brought/core';
import {
  buildEnemyDraft,
  computePotionHeal,
  deadlineFromSec,
  normalizeDirection,
} from '../helpers.ts';
import {
  ActorRenderable,
  ActorVisual,
  AimActionIntent,
  Collider,
  EnemyAiState,
  EnemyData,
  EnemyTag,
  FeedbackEvent,
  Game,
  GameFlow,
  Health,
  Input,
  PlayerCombatState,
  PlayerStats,
  PlayerTag,
  PointerHold,
  Time,
  ToastState,
  Transform2D,
  Tuning,
  UiIntent,
  WorldProgress,
  ZoneScope,
  initialPointerHold,
} from '../schema.ts';
import {
  findNearbyClosedChest,
  findNearbyInteractable,
  findTriggeredPortal,
  getZoneDef,
  getZoneEntryPoint,
  getZoneWalls,
} from '../zones.ts';

export const SnapshotPrevTransforms = Game.System(
  'Emberkeep/SnapshotPrevTransforms',
  {
    queries: {
      movers: Game.Query({
        selection: {
          current: Game.Query.read(Transform2D.Transform2D),
          previous: Game.Query.write(Transform2D.PreviousTransform2D),
        },
      }),
    },
  },
  ({ queries }) => {
    for (const { count, current, previous } of queries.movers.each()) {
      for (let i = 0; i < count; i++) {
        const cur = current[i]!;
        previous[i] = {
          x: cur.x,
          y: cur.y,
          rotation: cur.rotation,
          scaleX: cur.scaleX,
          scaleY: cur.scaleY,
        };
      }
    }
  },
);

export const StepPlayerInputAndMovement = Game.System(
  'Emberkeep/StepPlayerInputAndMovement',
  {
    resources: {
      input: Game.System.readResource(Input),
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      progress: Game.System.writeResource(WorldProgress),
      pointerHold: Game.System.writeResource(PointerHold),
    },
    events: {
      aimActions: Game.System.readEvent(AimActionIntent),
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      players: Game.Query({
        selection: {
          transform: Game.Query.write(Transform2D.Transform2D),
          visual: Game.Query.write(ActorVisual),
          collider: Game.Query.read(Collider),
          stats: Game.Query.write(PlayerStats),
          combat: Game.Query.write(PlayerCombatState),
        },
        with: [PlayerTag],
      }),
    },
  },
  ({ resources, events, queries }) => {
    const input = resources.input.get();
    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const progress = resources.progress.get();
    const dt = time.dt;

    // Drain mouse pointer combat events once per tick
    let pointerState = resources.pointerHold.get();
    let pointerAttackAim: Vec2.Vec2 | null = null;
    for (const aimEv of events.aimActions.all()) {
      if (aimEv._tag === 'attack') {
        pointerAttackAim = normalizeDirection(aimEv.dirX, aimEv.dirY, 0, 1);
      } else if (aimEv._tag === 'shieldSet') {
        const dir = normalizeDirection(aimEv.dirX, aimEv.dirY, pointerState.aimX, pointerState.aimY);
        pointerState = {
          shieldHeld: aimEv.held,
          aimX: dir.x,
          aimY: dir.y,
        };
      }
    }
    resources.pointerHold.set(pointerState);

    const walls = getZoneWalls(progress.zoneId, {
      cryptGateUnlocked: progress.cryptGateUnlocked,
      bossDefeated: progress.bossDefeated,
    });

    const moveVec = Vec2.clampLength(input.vectors.move, 1);
    const moveLen = Vec2.length(moveVec);
    const hasMove = moveLen > 0.05;

    for (const { count, transform, visual, collider, stats, combat } of queries.players.each()) {
      for (let i = 0; i < count; i++) {
        const curTransform = transform[i]!;
        const curVisual = visual[i]!;
        const curStats = stats[i]!;
        const curCombat = combat.get(i);
        const radius = collider[i]!.radius;

        let facingX = curVisual.facingX;
        let facingY = curVisual.facingY;
        if (hasMove && curCombat._tag !== 'dashing' && curCombat._tag !== 'windup' && curCombat._tag !== 'active') {
          const norm = normalizeDirection(moveVec.x, moveVec.y, facingX, facingY);
          facingX = norm.x;
          facingY = norm.y;
        }

        let nextStats = curStats;
        let nextCombatTag = curCombat._tag;

        // 1. Advance timed combat states
        if (curCombat._tag === 'dashing') {
          if (Clock.reached(time, curCombat.endStep)) {
            const tr = combat.transition(i, { from: 'dashing', to: 'idle' });
            if (tr.ok) nextCombatTag = 'idle';
          }
        } else if (curCombat._tag === 'hurt') {
          if (Clock.reached(time, curCombat.endStep)) {
            const tr = combat.transition(i, { from: 'hurt', to: 'idle' });
            if (tr.ok) nextCombatTag = 'idle';
          }
        } else if (curCombat._tag === 'windup') {
          if (Clock.reached(time, curCombat.endStep)) {
            const activeEnd = deadlineFromSec(time, tuning.player.swordActiveSec);
            const tr = combat.transition(i, {
              from: 'windup',
              to: 'active',
              data: {
                endStep: activeEnd,
                dirX: curCombat.dirX,
                dirY: curCombat.dirY,
                attackSeq: curCombat.attackSeq,
              },
            });
            if (tr.ok) {
              nextCombatTag = 'active';
              events.feedback.emit({
                _tag: 'sword_swing',
                x: curTransform.x,
                y: curTransform.y,
                dirX: curCombat.dirX,
                dirY: curCombat.dirY,
                bladeTier: curStats.bladeTier,
              });
            }
          }
        } else if (curCombat._tag === 'active') {
          if (Clock.reached(time, curCombat.endStep)) {
            const recoverEnd = deadlineFromSec(time, tuning.player.swordRecoverSec);
            const tr = combat.transition(i, {
              from: 'active',
              to: 'recover',
              data: { endStep: recoverEnd },
            });
            if (tr.ok) nextCombatTag = 'recover';
          }
        } else if (curCombat._tag === 'recover') {
          if (Clock.reached(time, curCombat.endStep)) {
            const tr = combat.transition(i, { from: 'recover', to: 'idle' });
            if (tr.ok) nextCombatTag = 'idle';
          }
        }

        // 2. Process dash input (allowed from idle, recover, guarding)
        const dashReady =
          nextStats.dashCooldownUntil === null || Clock.reached(time, nextStats.dashCooldownUntil);
        if (
          input.actions.dash.pressed &&
          dashReady &&
          (nextCombatTag === 'idle' || nextCombatTag === 'recover' || nextCombatTag === 'guarding')
        ) {
          const dashDir = hasMove
            ? normalizeDirection(moveVec.x, moveVec.y, facingX, facingY)
            : normalizeDirection(facingX, facingY, 0, 1);
          const dashEnd = deadlineFromSec(time, tuning.player.dashDurationSec);
          const dashCd = deadlineFromSec(
            time,
            tuning.player.dashDurationSec + tuning.player.dashCooldownSec,
          );
          const tr =
            nextCombatTag === 'idle'
              ? combat.transition(i, {
                  from: 'idle',
                  to: 'dashing',
                  data: { endStep: dashEnd, dirX: dashDir.x, dirY: dashDir.y },
                })
              : nextCombatTag === 'recover'
                ? combat.transition(i, {
                    from: 'recover',
                    to: 'dashing',
                    data: { endStep: dashEnd, dirX: dashDir.x, dirY: dashDir.y },
                  })
                : combat.transition(i, {
                    from: 'guarding',
                    to: 'dashing',
                    data: { endStep: dashEnd, dirX: dashDir.x, dirY: dashDir.y },
                  });
          if (tr.ok) {
            nextCombatTag = 'dashing';
            facingX = dashDir.x;
            facingY = dashDir.y;
            nextStats = {
              ...nextStats,
              dashCooldownUntil: dashCd,
            };
            events.feedback.emit({
              _tag: 'player_dash',
              x: curTransform.x,
              y: curTransform.y,
              dirX: dashDir.x,
              dirY: dashDir.y,
            });
          }
        }

        // 3. Process sword slash input (from idle or guarding)
        const wantAttack = input.actions.attack.pressed || pointerAttackAim !== null;
        if (wantAttack && (nextCombatTag === 'idle' || nextCombatTag === 'guarding')) {
          const attackDir = pointerAttackAim ?? normalizeDirection(facingX, facingY, 0, 1);
          const nextSeq = nextStats.attackSeq + 1;
          const windupEnd = deadlineFromSec(time, tuning.player.swordWindupSec);
          const tr =
            nextCombatTag === 'idle'
              ? combat.transition(i, {
                  from: 'idle',
                  to: 'windup',
                  data: {
                    endStep: windupEnd,
                    dirX: attackDir.x,
                    dirY: attackDir.y,
                    attackSeq: nextSeq,
                  },
                })
              : combat.transition(i, {
                  from: 'guarding',
                  to: 'windup',
                  data: {
                    endStep: windupEnd,
                    dirX: attackDir.x,
                    dirY: attackDir.y,
                    attackSeq: nextSeq,
                  },
                });
          if (tr.ok) {
            nextCombatTag = 'windup';
            facingX = attackDir.x;
            facingY = attackDir.y;
            nextStats = {
              ...nextStats,
              attackSeq: nextSeq,
            };
          }
        }

        // 4. Process shield guard / parry hold (from idle, recover, or stay guarding)
        const shieldHeld = input.actions.shield.held || pointerState.shieldHeld;
        if (shieldHeld && (nextCombatTag === 'idle' || nextCombatTag === 'recover')) {
          const guardDir = pointerState.shieldHeld
            ? normalizeDirection(pointerState.aimX, pointerState.aimY, facingX, facingY)
            : normalizeDirection(facingX, facingY, 0, 1);
          const parryReady =
            nextStats.parryCooldownUntil === null ||
            Clock.reached(time, nextStats.parryCooldownUntil);
          const parryUntil = parryReady
            ? deadlineFromSec(time, tuning.player.parryWindowSec)
            : null;
          const nextParryCd = parryReady
            ? deadlineFromSec(time, tuning.player.parryWindowSec + tuning.player.parryCooldownSec)
            : nextStats.parryCooldownUntil;
          const tr =
            nextCombatTag === 'idle'
              ? combat.transition(i, {
                  from: 'idle',
                  to: 'guarding',
                  data: { parryUntil, dirX: guardDir.x, dirY: guardDir.y },
                })
              : combat.transition(i, {
                  from: 'recover',
                  to: 'guarding',
                  data: { parryUntil, dirX: guardDir.x, dirY: guardDir.y },
                });
          if (tr.ok) {
            nextCombatTag = 'guarding';
            facingX = guardDir.x;
            facingY = guardDir.y;
            nextStats = {
              ...nextStats,
              parryCooldownUntil: nextParryCd,
            };
          }
        } else if (nextCombatTag === 'guarding') {
          if (!shieldHeld) {
            const tr = combat.transition(i, { from: 'guarding', to: 'idle' });
            if (tr.ok) nextCombatTag = 'idle';
          } else {
            const guardDir = pointerState.shieldHeld
              ? normalizeDirection(pointerState.aimX, pointerState.aimY, facingX, facingY)
              : normalizeDirection(facingX, facingY, 0, 1);
            facingX = guardDir.x;
            facingY = guardDir.y;
            const upd = combat.update(i, {
              state: 'guarding',
              data: (g) => ({
                parryUntil: g.parryUntil,
                dirX: guardDir.x,
                dirY: guardDir.y,
              }),
            });
            if (!upd.ok) {
              // state changed concurrently; ignore
            }
          }
        }

        // 5. Compute movement displacement & sweep against walls via Collide2.moveCircle
        const liveCombat = combat.get(i);
        let deltaX = 0;
        let deltaY = 0;

        if (liveCombat._tag === 'dashing') {
          deltaX = liveCombat.dirX * tuning.player.dashSpeed * dt;
          deltaY = liveCombat.dirY * tuning.player.dashSpeed * dt;
        } else if (liveCombat._tag === 'hurt') {
          deltaX = liveCombat.knockX * dt;
          deltaY = liveCombat.knockY * dt;
        } else if (liveCombat._tag === 'windup' || liveCombat._tag === 'active') {
          deltaX = moveVec.x * tuning.player.moveSpeed * 0.25 * dt;
          deltaY = moveVec.y * tuning.player.moveSpeed * 0.25 * dt;
        } else if (liveCombat._tag === 'guarding') {
          deltaX = moveVec.x * tuning.player.moveSpeed * tuning.player.guardMoveFactor * dt;
          deltaY = moveVec.y * tuning.player.moveSpeed * tuning.player.guardMoveFactor * dt;
        } else {
          deltaX = moveVec.x * tuning.player.moveSpeed * dt;
          deltaY = moveVec.y * tuning.player.moveSpeed * dt;
        }

        const moved = Collide2.moveCircle(
          { x: curTransform.x, y: curTransform.y },
          { x: deltaX, y: deltaY },
          radius,
          { boxes: walls },
        );

        const moving =
          Math.abs(moved.position.x - curTransform.x) > 0.01 ||
          Math.abs(moved.position.y - curTransform.y) > 0.01;

        transform[i] = {
          x: moved.position.x,
          y: moved.position.y,
          rotation: curTransform.rotation,
          scaleX: curTransform.scaleX,
          scaleY: curTransform.scaleY,
        };

        visual[i] = {
          facingX,
          facingY,
          moving,
          flashUntil: curVisual.flashUntil,
          attackArcSeq:
            liveCombat._tag === 'active' ? liveCombat.attackSeq : curVisual.attackArcSeq,
        };

        if (nextStats !== curStats) {
          stats[i] = nextStats;
        }

        // 6. Check portal trigger
        const portal = findTriggeredPortal(
          progress.zoneId,
          moved.position.x,
          moved.position.y,
          progress.cryptGateUnlocked,
          progress.bossDefeated,
        );
        if (portal !== null && progress.pendingZoneEntry === null) {
          resources.progress.update((p) => ({
            ...p,
            pendingZoneEntry: { zoneId: portal.targetZone, entry: portal.targetEntry },
          }));
        }
      }
    }
  },
);

export const StepPlayerInteract = Game.System(
  'Emberkeep/StepPlayerInteract',
  {
    resources: {
      input: Game.System.readResource(Input),
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      progress: Game.System.writeResource(WorldProgress),
      toast: Game.System.writeResource(ToastState),
      pointerHold: Game.System.writeResource(PointerHold),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
    },
    events: {
      uiIntents: Game.System.readEvent(UiIntent),
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      players: Game.Query({
        selection: {
          transform: Game.Query.read(Transform2D.Transform2D),
          health: Game.Query.write(Health),
          stats: Game.Query.write(PlayerStats),
        },
        with: [PlayerTag],
      }),
    },
  },
  ({ resources, nextMachines, events, queries }) => {
    const input = resources.input.get();
    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const progress = resources.progress.get();

    let wantPotion = input.actions.potion.pressed;
    let wantInteract = input.actions.interact.pressed;
    let wantOpenForge = false;
    for (const intent of events.uiIntents.all()) {
      if (intent._tag === 'usePotion') {
        wantPotion = true;
      } else if (intent._tag === 'interact') {
        wantInteract = true;
      } else if (intent._tag === 'openForge') {
        wantOpenForge = true;
      }
    }

    if (!wantPotion && !wantInteract && !wantOpenForge) {
      return;
    }

    for (const { count, transform, health, stats } of queries.players.each()) {
      if (count === 0) continue;
      const pPos = transform[0]!;
      const pHealth = health[0]!;
      let pStats = stats[0]!;

      // 1. Direct Forge open intent (when near blacksmith) or E interact
      if (wantInteract || wantOpenForge) {
        const nearItem = findNearbyInteractable(
          progress.zoneId,
          pPos.x,
          pPos.y,
          tuning.player.interactRadius,
          progress.cryptGateUnlocked,
        );

        if (nearItem !== null) {
          if (nearItem.kind === 'forge') {
            resources.pointerHold.set(initialPointerHold());
            const res = nextMachines.flow.transition({ from: 'Playing', to: 'Forge' });
            if (res.ok) {
              events.feedback.emit({ _tag: 'ui_click' });
            }
            return;
          }

          if (wantInteract && nearItem.kind === 'shrine') {
            health[0] = { current: pHealth.max, max: pHealth.max };
            pStats = {
              ...pStats,
              potions: Math.max(pStats.potions, pStats.maxPotions),
            };
            stats[0] = pStats;
            // Respawn non-boss enemies cleanly while keeping chests, key, gate, and boss defeat
            const bossOnly = progress.defeatedSpawnIds.filter((id) => id === 'sanctum_warden');
            resources.progress.update((p) => ({
              ...p,
              defeatedSpawnIds: bossOnly,
            }));
            resources.toast.set({
              code: 'shrine_rested',
              amount: 0,
              expireAt: deadlineFromSec(time, 2.0),
            });
            events.feedback.emit({
              _tag: 'shrine_rested',
              x: nearItem.x,
              y: nearItem.y,
            });
            return;
          }

          if (wantInteract && nearItem.kind === 'crypt_gate') {
            if (progress.hasCryptKey) {
              resources.progress.update((p) => ({
                ...p,
                cryptGateUnlocked: true,
              }));
              resources.toast.set({
                code: 'gate_unlocked',
                amount: 0,
                expireAt: deadlineFromSec(time, 2.4),
              });
              events.feedback.emit({
                _tag: 'gate_unlocked',
                x: nearItem.x,
                y: nearItem.y,
              });
            } else {
              resources.toast.set({
                code: 'gate_locked',
                amount: 0,
                expireAt: deadlineFromSec(time, 2.0),
              });
              events.feedback.emit({ _tag: 'ui_denied' });
            }
            return;
          }
        }

        if (wantInteract) {
          const chest = findNearbyClosedChest(
            progress.zoneId,
            pPos.x,
            pPos.y,
            tuning.player.interactRadius,
            progress.openedChests,
          );
          if (chest !== null) {
            pStats = {
              ...pStats,
              gold: pStats.gold + chest.gold,
              potions: pStats.potions + chest.potions,
            };
            stats[0] = pStats;

            const grantsKey = chest.grantsCryptKey === true;
            resources.progress.update((p) => ({
              ...p,
              openedChests: [...p.openedChests, chest.id],
              goldCollected: p.goldCollected + chest.gold,
              hasCryptKey: p.hasCryptKey || grantsKey,
            }));

            events.feedback.emit({
              _tag: 'chest_opened',
              x: chest.x,
              y: chest.y,
              gold: chest.gold,
              potions: chest.potions,
            });

            if (grantsKey) {
              events.feedback.emit({
                _tag: 'key_obtained',
                x: chest.x,
                y: chest.y,
              });
              resources.toast.set({
                code: 'key_obtained',
                amount: 0,
                expireAt: deadlineFromSec(time, 2.6),
              });
            } else {
              resources.toast.set({
                code: 'chest_opened',
                amount: chest.gold,
                expireAt: deadlineFromSec(time, 2.0),
              });
            }
            return;
          }
        }
      }

      // 2. Drink Healing Potion
      if (wantPotion) {
        const potionReady =
          pStats.potionCooldownUntil === null || Clock.reached(time, pStats.potionCooldownUntil);
        if (!potionReady) {
          return;
        }
        if (pStats.potions <= 0) {
          resources.toast.set({
            code: 'no_potions',
            amount: 0,
            expireAt: deadlineFromSec(time, 1.5),
          });
          events.feedback.emit({ _tag: 'ui_denied' });
          return;
        }
        if (pHealth.current >= pHealth.max) {
          resources.toast.set({
            code: 'hp_full',
            amount: 0,
            expireAt: deadlineFromSec(time, 1.5),
          });
          events.feedback.emit({ _tag: 'ui_denied' });
          return;
        }

        const healAmount = computePotionHeal(pStats.satchelTier, tuning);
        const nextHp = Math.min(pHealth.max, pHealth.current + healAmount);
        const actualHealed = nextHp - pHealth.current;

        health[0] = { current: nextHp, max: pHealth.max };
        stats[0] = {
          ...pStats,
          potions: pStats.potions - 1,
          potionCooldownUntil: deadlineFromSec(time, tuning.player.potionCooldownSec),
        };
        events.feedback.emit({
          _tag: 'potion_used',
          x: pPos.x,
          y: pPos.y,
          healed: actualHealed,
        });
      }
    }
  },
);

export const ApplyZoneTransition = Game.System(
  'Emberkeep/ApplyZoneTransition',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      progress: Game.System.writeResource(WorldProgress),
      toast: Game.System.writeResource(ToastState),
    },
    events: {
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      players: Game.Query({
        selection: {
          transform: Game.Query.write(Transform2D.Transform2D),
          previous: Game.Query.write(Transform2D.PreviousTransform2D),
          combat: Game.Query.write(PlayerCombatState),
        },
        with: [PlayerTag],
      }),
    },
    commands: Command.allow(
      Command.despawnsScope(ZoneScope),
      Command.spawns(
        EnemyTag,
        Transform2D.Transform2D,
        Transform2D.PreviousTransform2D,
        ActorRenderable,
        ActorVisual,
        Collider,
        Health,
        EnemyData,
        EnemyAiState,
      ),
    ),
  },
  ({ resources, events, queries, commands }) => {
    const progress = resources.progress.get();
    const pending = progress.pendingZoneEntry;
    if (pending === null) {
      return;
    }

    const time = resources.time.get();
    const tuning = resources.tuning.get();
    const prevZoneId = progress.zoneId;
    const nextZoneId = pending.zoneId;
    const arrival = getZoneEntryPoint(nextZoneId, pending.entry);

    // Despawn all entities in the old zone
    commands.despawnScope(ZoneScope);

    // Teleport player writing BOTH Transform2D and PreviousTransform2D (zero interpolation streak!)
    for (const { count, transform, previous, combat } of queries.players.each()) {
      if (count === 0) continue;
      const arrivedTransform = {
        x: arrival.x,
        y: arrival.y,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      };
      transform[0] = arrivedTransform;
      previous[0] = arrivedTransform;

      const curState = combat.get(0)._tag;
      if (curState !== 'idle') {
        const resetRes = combat.transition(0, { from: curState, to: 'idle' });
        if (!resetRes.ok) {
          // ignored
        }
      }
    }

    // Spawn undefeated enemies belonging to the destination zone
    const nextZone = getZoneDef(nextZoneId);
    for (const spawn of nextZone.enemySpawns) {
      if (progress.defeatedSpawnIds.includes(spawn.spawnId)) {
        continue;
      }
      commands.spawnIn(ZoneScope, buildEnemyDraft(spawn, tuning));
    }

    resources.progress.update((p) => ({
      ...p,
      zoneId: nextZoneId,
      pendingZoneEntry: null,
    }));

    if (nextZoneId === 'sanctum' && !progress.bossDefeated) {
      resources.toast.set({
        code: 'sanctum_sealed',
        amount: 0,
        expireAt: deadlineFromSec(time, 2.4),
      });
    }

    events.feedback.emit({
      _tag: 'zone_changed',
      from: prevZoneId,
      to: nextZoneId,
    });
  },
);
