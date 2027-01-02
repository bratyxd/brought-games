import {
  Clock,
  Command,
  Condition,
  Ops,
  QUAT_IDENTITY,
  quatFromAxisAngle,
  steerArrive,
  steerFlee,
  steerSeek,
  steerSeparate,
  type Vec3Like,
} from 'brought/core';
import {
  buildPillarSpatialHash,
  resolveArenaMovement,
  type OpenGatesState,
  type PillarObstacle,
} from './arena.ts';
import {
  evaluateHeroIncomingDamage,
  isPointInTelegraph,
  isTargetInMeleeArc,
  normalizeDirXZ,
} from './combat.ts';
import { CombatFeedbackEvent, SfxEvent, SimLogEventDescriptor } from './events.ts';
import {
  ColliderCylinder,
  Director,
  Enemy,
  EnemyState,
  Health,
  HeroCombatState,
  HeroTag,
  Obstacle,
  PlayerProgression,
  Poise,
  Projectile,
  Renderable3D,
  RiftTetherMark,
  RuneShrine,
  Telegraph,
  Tuning,
  Velocity3D,
  ZoneGate,
  deadlineAfter,
  gameClock,
  transform3D,
  type BoundGame,
  type GameFlowMachine,
} from './schema.ts';
import type { EnemyArchetype, ZoneId } from './tuning.ts';

export interface WaveSpawnEntry {
  readonly archetype: EnemyArchetype;
  readonly x: number;
  readonly z: number;
}

export const CAUSEWAY_WAVE_1: readonly WaveSpawnEntry[] = [
  { archetype: 'stalker', x: -5.5, z: -6.5 },
  { archetype: 'stalker', x: 0.0, z: -8.5 },
  { archetype: 'stalker', x: 5.5, z: -6.5 },
] as const;

export const CAUSEWAY_WAVE_2: readonly WaveSpawnEntry[] = [
  { archetype: 'stalker', x: -6.0, z: -4.5 },
  { archetype: 'stalker', x: 6.0, z: -4.5 },
  { archetype: 'caster', x: -4.0, z: -10.0 },
  { archetype: 'caster', x: 4.0, z: -10.0 },
] as const;

export const CLOISTER_WAVE_1: readonly WaveSpawnEntry[] = [
  { archetype: 'sentinel', x: 0.0, z: -34.0 },
  { archetype: 'stalker', x: -6.5, z: -32.0 },
  { archetype: 'stalker', x: 6.5, z: -32.0 },
  { archetype: 'caster', x: 0.0, z: -42.0 },
] as const;

export const CLOISTER_WAVE_2: readonly WaveSpawnEntry[] = [
  { archetype: 'sentinel', x: -4.5, z: -35.0 },
  { archetype: 'sentinel', x: 4.5, z: -35.0 },
  { archetype: 'stalker', x: -8.0, z: -31.0 },
  { archetype: 'stalker', x: 8.0, z: -31.0 },
  { archetype: 'caster', x: -5.0, z: -43.0 },
  { archetype: 'caster', x: 5.0, z: -43.0 },
] as const;

export const BOSS_PHASE2_ADDS: readonly WaveSpawnEntry[] = [
  { archetype: 'stalker', x: -7.0, z: -69.0 },
  { archetype: 'stalker', x: 7.0, z: -69.0 },
] as const;

const BOSS_VOID_FAN_OFFSETS: readonly number[] = [-0.52, -0.26, 0, 0.26, 0.52] as const;

function renderableKindForArchetype(
  archetype: EnemyArchetype,
): 'enemy_stalker' | 'enemy_caster' | 'enemy_sentinel' | 'boss_warden' {
  if (archetype === 'stalker') return 'enemy_stalker';
  if (archetype === 'caster') return 'enemy_caster';
  if (archetype === 'sentinel') return 'enemy_sentinel';
  return 'boss_warden';
}

function secondsToPhaseUnits(seconds: number, normalUnitsPerStep: number): number {
  const steps = Math.max(1, Math.round(seconds * gameClock.hz));
  return steps * normalUnitsPerStep;
}

function angleDeltaShortest(fromYaw: number, toYaw: number): number {
  let diff = (toYaw - fromYaw) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function createEnemySystems(Game: BoundGame, GameFlow: GameFlowMachine) {
  const isPlaying = Condition.inState(GameFlow, 'Playing');

  const StepZoneAndBossDirector = Game.System(
    'Game/StepZoneAndBossDirector',
    {
      resources: {
        time: Game.System.readResource(gameClock.Time),
        tuning: Game.System.readResource(Tuning),
        director: Game.System.writeResource(Director),
      },
      events: {
        feedback: Game.System.writeEvent(CombatFeedbackEvent),
        sfx: Game.System.writeEvent(SfxEvent),
        simLog: Game.System.writeEvent(SimLogEventDescriptor),
      },
      nextMachines: {
        flow: Game.System.nextState(GameFlow),
      },
      commands: Command.allow(
        Command.spawns(
          Enemy,
          EnemyState,
          Health,
          Poise,
          RiftTetherMark,
          Velocity3D,
          ColliderCylinder,
          Renderable3D,
          transform3D.Transform,
          transform3D.PreviousTransform,
        ),
        Command.despawns(Telegraph),
      ),
      queries: {
        heroes: Game.Query({
          selection: {
            hero: Game.Query.write(HeroTag),
            combat: Game.Query.write(HeroCombatState),
            progression: Game.Query.read(PlayerProgression),
            health: Game.Query.write(Health),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        enemies: Game.Query({
          selection: {
            enemy: Game.Query.write(Enemy),
            state: Game.Query.write(EnemyState),
            health: Game.Query.read(Health),
            poise: Game.Query.write(Poise),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        shrines: Game.Query({
          selection: {
            shrine: Game.Query.write(RuneShrine),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        gates: Game.Query({
          selection: {
            gate: Game.Query.write(ZoneGate),
          },
        }),
        telegraphs: Game.Query({
          selection: {
            telegraph: Game.Query.read(Telegraph),
          },
        }),
      },
      when: [isPlaying],
    },
    ({ resources, events, nextMachines, commands, queries }) => {
      const time = resources.time.get();
      const tuning = resources.tuning.get();
      const director = resources.director.get();

      let heroX = 0;
      let heroZ = 0;
      let heroDeadStep: number | null = null;
      for (const { count, combat, transform } of queries.heroes.each()) {
        if (count > 0) {
          const c = combat.get(0);
          const tf = transform[0]!;
          heroX = tf.position.x;
          heroZ = tf.position.z;
          if (c._tag === 'Dead') {
            heroDeadStep = c.diedAtStep;
          }
          break;
        }
      }

      // Transition Hero Dead -> Defeat after 0.75s dramatic beat.
      if (heroDeadStep !== null) {
        const defeatBeatSteps = Math.round(0.75 * gameClock.hz);
        if (time.step - heroDeadStep >= defeatBeatSteps) {
          resources.director.set({ ...director, runEndStep: time.step });
          events.simLog.emit({
            level: 'info',
            category: 'flow',
            message: 'Defeat',
          });
          nextMachines.flow.transition({ from: 'Playing', to: 'Defeat' });
        }
        return;
      }

      const spawnWave = (entries: readonly WaveSpawnEntry[], zone: ZoneId) => {
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i]!;
          const spec = tuning.enemies[entry.archetype];
          const tf = {
            position: { x: entry.x, y: 0, z: entry.z },
            rotation: QUAT_IDENTITY,
            scale: { x: 1, y: 1, z: 1 },
          };
          const strafeSign: -1 | 1 = i % 2 === 0 ? 1 : -1;
          commands.spawn(
            Game.Command.spawn(
              [
                Enemy,
                {
                  archetype: entry.archetype,
                  zone,
                  homeX: entry.x,
                  homeZ: entry.z,
                  facingYaw: 0,
                  attackPattern: 0,
                  phaseUnits: 0,
                  phaseTargetUnits: 1,
                  cooldownUnits: Math.round((0.35 + i * 0.12) * gameClock.hz) * tuning.chrono.enemyTimeUnitsNormal,
                  hitHeroThisSwing: false,
                  targetX: entry.x,
                  targetZ: entry.z,
                  strafeSign,
                  hitFlashUntil: null,
                },
              ],
              [EnemyState, { _tag: 'Chase' }],
              [Health, { hp: spec.maxHp, maxHp: spec.maxHp }],
              [
                Poise,
                {
                  poise: spec.maxPoise,
                  maxPoise: spec.maxPoise,
                  staggeredUntil: null,
                  regenAfter: null,
                },
              ],
              [RiftTetherMark, { markedUntil: null, stacks: 0 }],
              [Velocity3D, { vx: 0, vy: 0, vz: 0 }],
              [ColliderCylinder, { radius: spec.radius, height: spec.height }],
              [Renderable3D, { kind: renderableKindForArchetype(entry.archetype), variant: 0 }],
              [transform3D.Transform, tf],
              [transform3D.PreviousTransform, tf],
            ),
          );
        }
      };

      const unlockShrineAndOpenGate = (zone: ZoneId) => {
        for (const { count, shrine, transform } of queries.shrines.each()) {
          for (let i = 0; i < count; i++) {
            const sh = shrine[i]!;
            if (sh.zone === zone && !sh.unlocked) {
              shrine[i] = { ...sh, unlocked: true };
              const stf = transform[i]!;
              events.feedback.emit({
                _tag: 'ShrineUnlocked',
                zone,
                x: stf.position.x,
                z: stf.position.z,
              });
              events.sfx.emit({
                cue: 'shrine_open',
                position: { x: stf.position.x, y: 1.0, z: stf.position.z },
              });
            }
          }
        }
        for (const { count, gate } of queries.gates.each()) {
          for (let i = 0; i < count; i++) {
            const g = gate[i]!;
            if (g.zone === zone && !g.open) {
              gate[i] = { ...g, open: true };
              events.feedback.emit({
                _tag: 'GateOpened',
                zone,
                z: g.z,
              });
              events.sfx.emit({
                cue: 'gate_open',
                position: { x: 0, y: 1.5, z: g.z },
              });
            }
          }
        }
      };

      // Count living enemies per zone and inspect Boss state.
      let livingCauseway = 0;
      let livingCloister = 0;
      let livingBoss = false;
      let bossHpRatio = 1;
      let bossX = tuning.arena.bossSpawn.x;
      let bossZ = tuning.arena.bossSpawn.z;

      queries.enemies.eachById((batch, idx) => {
        const st = batch.state.get(idx);
        if (st._tag === 'Dead') return;
        const en = batch.enemy[idx]!;
        if (en.zone === 'causeway') livingCauseway += 1;
        else if (en.zone === 'cloister') livingCloister += 1;
        if (en.archetype === 'boss') {
          livingBoss = true;
          const hp = batch.health[idx]!;
          bossHpRatio = hp.hp / hp.maxHp;
          const tf = batch.transform[idx]!;
          bossX = tf.position.x;
          bossZ = tf.position.z;
        }
      });

      // Zone 0 — Sunlit Causeway (2 waves).
      if (!director.zone0Cleared) {
        if (director.waveIndex === 0 && livingCauseway === 0) {
          spawnWave(CAUSEWAY_WAVE_1, 'causeway');
          resources.director.set({ ...director, waveIndex: 1 });
          return;
        }
        if (director.waveIndex === 1 && livingCauseway === 0) {
          spawnWave(CAUSEWAY_WAVE_2, 'causeway');
          resources.director.set({ ...director, waveIndex: 2 });
          return;
        }
        if (director.waveIndex === 2 && livingCauseway === 0) {
          unlockShrineAndOpenGate('causeway');
          resources.director.set({
            ...director,
            zone0Cleared: true,
            highestZoneUnlocked: 'cloister',
          });
          events.simLog.emit({
            level: 'info',
            category: 'director',
            message: 'Zone cleared: causeway',
          });
          return;
        }
      }

      // Zone 1 — Shattered Cloister (2 waves, starts once hero enters Cloister).
      if (director.zone0Cleared && !director.zone1Cleared) {
        if (director.waveIndex === 2 && heroZ <= -22.5 && livingCloister === 0) {
          spawnWave(CLOISTER_WAVE_1, 'cloister');
          resources.director.set({ ...director, waveIndex: 3 });
          return;
        }
        if (director.waveIndex === 3 && livingCloister === 0) {
          spawnWave(CLOISTER_WAVE_2, 'cloister');
          resources.director.set({ ...director, waveIndex: 4 });
          return;
        }
        if (director.waveIndex === 4 && livingCloister === 0) {
          unlockShrineAndOpenGate('cloister');
          resources.director.set({
            ...director,
            zone1Cleared: true,
            highestZoneUnlocked: 'sanctum',
          });
          events.simLog.emit({
            level: 'info',
            category: 'director',
            message: 'Zone cleared: cloister',
          });
          return;
        }
      }

      // Zone 2 — Sanctum of the Rift Warden (Boss awakening at z <= -58).
      if (director.zone1Cleared && !director.zone2Cleared && !director.bossActive) {
        if (heroZ <= -58.0) {
          spawnWave(
            [
              {
                archetype: 'boss',
                x: tuning.arena.bossSpawn.x,
                z: tuning.arena.bossSpawn.z,
              },
            ],
            'sanctum',
          );
          resources.director.set({
            ...director,
            currentZone: 'sanctum',
            bossActive: true,
            bossPhase: 1,
            waveIndex: 5,
          });
          events.simLog.emit({
            level: 'info',
            category: 'boss',
            message: 'Boss awakened: Rift Warden',
          });
          return;
        }
      }

      // Active Boss Encounter: Phase 2 Awakening (<55% HP) & Victory on Boss Death.
      if (director.bossActive && !director.zone2Cleared) {
        if (!livingBoss) {
          // Clear any leftover telegraphs and transition cleanly to Victory!
          for (const { count, entities } of queries.telegraphs.each()) {
            for (let t = 0; t < count; t++) {
              commands.despawn(entities[t]!);
            }
          }
          resources.director.set({
            ...director,
            zone2Cleared: true,
            bossActive: false,
            runEndStep: time.step,
          });
          events.feedback.emit({
            _tag: 'BossDefeated',
            x: bossX,
            z: bossZ,
          });
          events.sfx.emit({
            cue: 'boss_defeat',
            position: { x: bossX, y: 1.5, z: bossZ },
          });
          events.simLog.emit({
            level: 'info',
            category: 'flow',
            message: 'Victory',
          });
          nextMachines.flow.transition({ from: 'Playing', to: 'Victory' });
          return;
        }

        // Phase 2 transition at <= 55% HP: shockwave + 50% poise restore + 2 Stalker adds.
        if (
          director.bossPhase === 1 &&
          bossHpRatio <= tuning.enemies.boss.phase2HpRatio
        ) {
          // Restore 50% boss poise, clear stagger, and queue Phase 2 signature Cross-Arena Rift Beam Lanes!
          queries.enemies.eachById((batch, idx) => {
            if (batch.enemy[idx]!.archetype !== 'boss') return;
            const st = batch.state.get(idx);
            const curP = batch.poise[idx]!;
            const nextPoise = Math.min(curP.maxPoise, curP.poise + curP.maxPoise * 0.5);
            batch.poise[idx] = {
              poise: nextPoise,
              maxPoise: curP.maxPoise,
              staggeredUntil: null,
              regenAfter: null,
            };
            const curE = batch.enemy[idx]!;
            batch.enemy[idx] = {
              ...curE,
              attackPattern: 3,
              cooldownUnits: 0,
            };
            if (st._tag === 'Staggered') {
              const rec = batch.state.transition(idx, { from: 'Staggered', to: 'Chase' });
              if (!rec.ok) return;
            }
          });

          if (!director.bossSummonedAdds) {
            spawnWave(BOSS_PHASE2_ADDS, 'sanctum');
          }

          // Arena shockwave knocks Hero if within 5.5m without i-frames.
          const shockDistSq = (heroX - bossX) * (heroX - bossX) + (heroZ - bossZ) * (heroZ - bossZ);
          if (shockDistSq <= 5.5 * 5.5) {
            for (const { count, hero, combat, progression, health, transform } of queries.heroes.each()) {
              if (count > 0) {
                const hCombat = combat.get(0);
                if (hCombat._tag === 'Dead') break;
                const hData = hero[0]!;
                const hProg = progression[0]!;
                const hTf = transform[0]!;
                const evalDmg = evaluateHeroIncomingDamage({
                  rawDamage: Math.round(tuning.enemies.boss.damage * 0.75),
                  time,
                  invulnUntil: hData.invulnUntil,
                  hyperArmorUntil: hData.hyperArmorUntil,
                  runes: hProg.runes,
                  tuning,
                });
                if (evalDmg.applied) {
                  const hHealth = health[0]!;
                  const nextHp = Math.max(0, hHealth.hp - evalDmg.damage);
                  health[0] = { hp: nextHp, maxHp: hHealth.maxHp };
                  hero[0] = {
                    ...hData,
                    invulnUntil: deadlineAfter(time, tuning.hero.postHitInvulnSec),
                    hitFlashUntil: deadlineAfter(time, tuning.juice.hitFlashDurationSec),
                  };
                  events.feedback.emit({
                    _tag: 'HeroDamaged',
                    x: hTf.position.x,
                    z: hTf.position.z,
                    amount: evalDmg.damage,
                    remainingHp: nextHp,
                  });
                  if (nextHp <= 0) {
                    const dieRes = combat.transition(0, {
                      from: hCombat._tag,
                      to: 'Dead',
                      data: { diedAtStep: time.step },
                    });
                    if (dieRes.ok) {
                      events.sfx.emit({ cue: 'hero_death' });
                    }
                  } else {
                    events.sfx.emit({ cue: 'hero_hit' });
                  }
                }
                break;
              }
            }
          }

          const latestDir = resources.director.get();
          resources.director.set({
            ...latestDir,
            bossPhase: 2,
            bossSummonedAdds: true,
          });
          events.feedback.emit({
            _tag: 'BossPhaseShift',
            phase: 2,
            x: bossX,
            z: bossZ,
          });
          events.sfx.emit({
            cue: 'boss_phase2',
            position: { x: bossX, y: 1.5, z: bossZ },
          });
          events.simLog.emit({
            level: 'info',
            category: 'boss',
            message: 'Boss phase 2',
          });
        }
      }
    },
  );

  const StepEnemiesAndBoss = Game.System(
    'Game/StepEnemiesAndBoss',
    {
      resources: {
        time: Game.System.readResource(gameClock.Time),
        tuning: Game.System.readResource(Tuning),
        director: Game.System.writeResource(Director),
      },
      events: {
        feedback: Game.System.writeEvent(CombatFeedbackEvent),
        sfx: Game.System.writeEvent(SfxEvent),
      },
      commands: Command.allow(
        Command.spawns(
          Telegraph,
          Projectile,
          Renderable3D,
          transform3D.Transform,
          transform3D.PreviousTransform,
        ),
        Command.despawns(Telegraph),
      ),
      queries: {
        heroes: Game.Query({
          selection: {
            hero: Game.Query.write(HeroTag),
            combat: Game.Query.write(HeroCombatState),
            progression: Game.Query.read(PlayerProgression),
            health: Game.Query.write(Health),
            collider: Game.Query.read(ColliderCylinder),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
        enemies: Game.Query({
          selection: {
            enemy: Game.Query.write(Enemy),
            state: Game.Query.write(EnemyState),
            poise: Game.Query.write(Poise),
            velocity: Game.Query.write(Velocity3D),
            collider: Game.Query.read(ColliderCylinder),
            transform: Game.Query.write(transform3D.Transform),
          },
        }),
        telegraphs: Game.Query({
          selection: {
            telegraph: Game.Query.write(Telegraph),
          },
        }),
        gates: Game.Query({
          selection: {
            gate: Game.Query.read(ZoneGate),
          },
        }),
        pillars: Game.Query({
          selection: {
            obstacle: Game.Query.read(Obstacle),
            transform: Game.Query.read(transform3D.Transform),
          },
        }),
      },
      when: [isPlaying],
    },
    ({ resources, events, commands, queries }) => {
      const time = resources.time.get();
      const dt = time.dt;
      const tuning = resources.tuning.get();
      const director = resources.director.get();

      const chronoActive =
        director.chronoUntil !== null && !Clock.reached(time, director.chronoUntil);
      const normalUnits = tuning.chrono.enemyTimeUnitsNormal;
      const unitStep = chronoActive ? tuning.chrono.enemyTimeUnitsChrono : normalUnits;
      const speedScale = unitStep / normalUnits;

      let causewayOpen = false;
      let cloisterOpen = false;
      for (const { count, gate } of queries.gates.each()) {
        for (let i = 0; i < count; i++) {
          const g = gate[i]!;
          if (g.zone === 'causeway' && g.open) causewayOpen = true;
          if (g.zone === 'cloister' && g.open) cloisterOpen = true;
        }
      }
      const openGates: OpenGatesState = { causewayOpen, cloisterOpen };

      const pillars: PillarObstacle[] = [];
      for (const { count, entities, obstacle, transform } of queries.pillars.each()) {
        for (let i = 0; i < count; i++) {
          const ob = obstacle[i]!;
          const tf = transform[i]!;
          pillars.push({
            id: entities[i]! as number,
            x: tf.position.x,
            z: tf.position.z,
            radius: ob.radius,
          });
        }
      }
      const pillarHash = buildPillarSpatialHash(pillars, 4);

      let heroExists = false;
      let heroDead = false;
      let heroX = 0;
      let heroZ = 0;
      let heroRadius = tuning.hero.radius;
      for (const { count, combat, collider, transform } of queries.heroes.each()) {
        if (count > 0) {
          heroExists = true;
          heroDead = combat.get(0)._tag === 'Dead';
          const tf = transform[0]!;
          heroX = tf.position.x;
          heroZ = tf.position.z;
          heroRadius = collider[0]!.radius;
          break;
        }
      }
      if (!heroExists) return;

      // Snapshot living enemy positions in ascending entity ID order for deterministic separation steering.
      const livingPositions: Array<{ readonly id: number; readonly pos: Vec3Like }> = [];
      queries.enemies.eachById((batch, idx) => {
        if (batch.state.get(idx)._tag === 'Dead') return;
        const tf = batch.transform[idx]!;
        livingPositions.push({
          id: batch.entities[idx]! as number,
          pos: { x: tf.position.x, y: 0, z: tf.position.z },
        });
      });

      const despawnTelegraphsOwnedBy = (ownerId: number) => {
        for (const { count, entities, telegraph } of queries.telegraphs.each()) {
          for (let t = 0; t < count; t++) {
            if (telegraph[t]!.ownerEntityId === ownerId) {
              commands.despawn(entities[t]!);
            }
          }
        }
      };

      const updateTelegraphProgressOwnedBy = (ownerId: number, progress: number, danger: boolean) => {
        for (const { count, telegraph } of queries.telegraphs.each()) {
          for (let t = 0; t < count; t++) {
            const tg = telegraph[t]!;
            if (tg.ownerEntityId === ownerId) {
              telegraph[t] = { ...tg, progress, danger };
            }
          }
        }
      };

      const strikeHero = (rawDamage: number): boolean => {
        if (heroDead) return false;
        let struck = false;
        for (const { count, hero, combat, progression, health, transform } of queries.heroes.each()) {
          if (count === 0) break;
          const hCombat = combat.get(0);
          if (hCombat._tag === 'Dead') {
            heroDead = true;
            break;
          }
          const hData = hero[0]!;
          const hProg = progression[0]!;
          const hTf = transform[0]!;
          const evalDmg = evaluateHeroIncomingDamage({
            rawDamage,
            time,
            invulnUntil: hData.invulnUntil,
            hyperArmorUntil: hData.hyperArmorUntil,
            runes: hProg.runes,
            tuning,
          });
          if (!evalDmg.applied) break;

          struck = true;
          const hHealth = health[0]!;
          const nextHp = Math.max(0, hHealth.hp - evalDmg.damage);
          health[0] = { hp: nextHp, maxHp: hHealth.maxHp };
          hero[0] = {
            ...hData,
            invulnUntil: deadlineAfter(time, tuning.hero.postHitInvulnSec),
            hitFlashUntil: deadlineAfter(time, tuning.juice.hitFlashDurationSec),
          };
          const dirNow = resources.director.get();
          resources.director.set({
            ...dirNow,
            damageTaken: dirNow.damageTaken + evalDmg.damage,
          });
          events.feedback.emit({
            _tag: 'HeroDamaged',
            x: hTf.position.x,
            z: hTf.position.z,
            amount: evalDmg.damage,
            remainingHp: nextHp,
          });

          if (nextHp <= 0) {
            const dieRes = combat.transition(0, {
              from: hCombat._tag,
              to: 'Dead',
              data: { diedAtStep: time.step },
            });
            if (dieRes.ok) {
              heroDead = true;
              events.sfx.emit({
                cue: 'hero_death',
                position: { x: hTf.position.x, y: hTf.position.y, z: hTf.position.z },
              });
            }
          } else {
            events.sfx.emit({
              cue: 'hero_hit',
              position: { x: hTf.position.x, y: hTf.position.y, z: hTf.position.z },
            });
            if (
              evalDmg.causesHitstun &&
              (hCombat._tag === 'Idle' ||
                hCombat._tag === 'Charging' ||
                hCombat._tag === 'Attacking')
            ) {
              const stunRes = combat.transition(0, {
                from: hCombat._tag,
                to: 'Hitstun',
                data: { endAt: deadlineAfter(time, tuning.hero.hitstunSec) },
              });
              if (!stunRes.ok) break;
            }
          }
          break;
        }
        return struck;
      };

      const spawnEnemyProjectile = (
        originX: number,
        originZ: number,
        dirX: number,
        dirZ: number,
        speed: number,
        damage: number,
        poiseDamage: number,
      ) => {
        const yaw = Ops.atan2(dirX, dirZ);
        const tf = {
          position: { x: originX, y: 1.0, z: originZ },
          rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, yaw),
          scale: { x: 1, y: 1, z: 1 },
        };
        commands.spawn(
          Game.Command.spawn(
            [
              Projectile,
              {
                owner: 'enemy',
                kind: 'void_bolt',
                dirX,
                dirZ,
                speed,
                damage,
                poiseDamage,
                radius: 0.42,
                expiresAt: deadlineAfter(time, 2.2),
                pierce: false,
                hitIds: [],
              },
            ],
            [Renderable3D, { kind: 'projectile_enemy', variant: 0 }],
            [transform3D.Transform, tf],
            [transform3D.PreviousTransform, tf],
          ),
        );
      };

      queries.enemies.eachById((batch, idx) => {
        const eId = batch.entities[idx]! as number;
        const st = batch.state.get(idx);
        if (st._tag === 'Dead') {
          batch.velocity[idx] = { vx: 0, vy: 0, vz: 0 };
          return;
        }

        const curPoise = batch.poise[idx]!;
        if (st._tag === 'Staggered') {
          batch.velocity[idx] = { vx: 0, vy: 0, vz: 0 };
          if (Clock.reached(time, st.endAt)) {
            const recRes = batch.state.transition(idx, { from: 'Staggered', to: 'Chase' });
            if (recRes.ok) {
              batch.poise[idx] = {
                poise: curPoise.maxPoise,
                maxPoise: curPoise.maxPoise,
                staggeredUntil: null,
                regenAfter: null,
              };
            }
          }
          return;
        }

        // Delayed Poise regeneration after poise regen delay expires.
        if (
          curPoise.poise < curPoise.maxPoise &&
          curPoise.regenAfter !== null &&
          Clock.reached(time, curPoise.regenAfter)
        ) {
          const nextPoise = Math.min(
            curPoise.maxPoise,
            curPoise.poise + tuning.poise.regenPerSec * dt,
          );
          batch.poise[idx] = {
            poise: nextPoise,
            maxPoise: curPoise.maxPoise,
            staggeredUntil: null,
            regenAfter: nextPoise >= curPoise.maxPoise ? null : curPoise.regenAfter,
          };
        }

        const curEnemy = batch.enemy[idx]!;
        const spec = tuning.enemies[curEnemy.archetype];
        const curTf = batch.transform[idx]!;
        const curVel = batch.velocity[idx]!;
        const curCol = batch.collider[idx]!;

        const toHeroX = heroX - curTf.position.x;
        const toHeroZ = heroZ - curTf.position.z;
        const distSq = toHeroX * toHeroX + toHeroZ * toHeroZ;
        const dist = Math.sqrt(distSq);
        const dirToHero = normalizeDirXZ(toHeroX, toHeroZ, curEnemy.facingYaw);

        let nextFacingYaw = curEnemy.facingYaw;
        let nextCooldownUnits = Math.max(0, curEnemy.cooldownUnits - unitStep);
        let nextPhaseUnits = curEnemy.phaseUnits;
        let nextPhaseTargetUnits = curEnemy.phaseTargetUnits;
        let nextAttackPattern = curEnemy.attackPattern;
        let nextHitHero = curEnemy.hitHeroThisSwing;
        let nextTargetX = curEnemy.targetX;
        let nextTargetZ = curEnemy.targetZ;
        let nextStrafeSign = curEnemy.strafeSign;
        let vx = 0;
        let vz = 0;
        let posX = curTf.position.x;
        let posZ = curTf.position.z;

        const isBossPhase2 = curEnemy.archetype === 'boss' && director.bossPhase === 2;
        const bossCadenceMult = isBossPhase2 ? 0.78 : 1.0;

        if (st._tag === 'Idle') {
          if (!heroDead && dist <= spec.aggroRange) {
            const chaseRes = batch.state.transition(idx, { from: 'Idle', to: 'Chase' });
            if (!chaseRes.ok) return;
          }
        } else if (st._tag === 'Chase') {
          if (heroDead) {
            const idleRes = batch.state.transition(idx, { from: 'Chase', to: 'Idle' });
            if (!idleRes.ok) return;
          } else {
            // Smooth facing rotation (Sentinel turns deliberately so flanking behind shield is rewarding).
            let facingAlignedForAttack = true;
            if (curEnemy.archetype === 'sentinel') {
              const turnDelta = angleDeltaShortest(nextFacingYaw, dirToHero.yaw);
              const maxTurn = 2.8 * speedScale * dt;
              nextFacingYaw += Math.max(-maxTurn, Math.min(maxTurn, turnDelta));
              facingAlignedForAttack = Math.abs(angleDeltaShortest(nextFacingYaw, dirToHero.yaw)) <= 0.75;
            } else {
              nextFacingYaw = dirToHero.yaw;
            }

            // Determine attack eligibility & pattern.
            const bossPatternCount = isBossPhase2 ? 4 : 3;
            const nextBossPattern = nextAttackPattern % bossPatternCount;
            const effectiveAttackRange =
              curEnemy.archetype === 'boss'
                ? nextBossPattern === 0
                  ? spec.attackRange
                  : 15.0
                : spec.attackRange;

            if (nextCooldownUnits <= 0 && dist <= effectiveAttackRange && facingAlignedForAttack) {
              const pattern = curEnemy.archetype === 'boss' ? nextBossPattern : 0;
              const windupSec =
                curEnemy.archetype === 'boss' && pattern === 3
                  ? 0.85
                  : spec.windupSec * bossCadenceMult;
              const targetUnits = secondsToPhaseUnits(windupSec, normalUnits);
              const windRes = batch.state.transition(idx, {
                from: 'Chase',
                to: 'Windup',
                data: { pattern },
              });
              if (windRes.ok) {
                nextPhaseUnits = 0;
                nextPhaseTargetUnits = targetUnits;
                nextHitHero = false;
                nextTargetX = heroX;
                nextTargetZ = heroZ;
                if (curEnemy.archetype !== 'sentinel') {
                  nextFacingYaw = dirToHero.yaw;
                }

                // Spawn exact ground telegraph matching archetype & boss pattern.
                if (curEnemy.archetype === 'stalker') {
                  commands.spawn(
                    Game.Command.spawn([
                      Telegraph,
                      {
                        ownerEntityId: eId,
                        shape: 'cone',
                        x: posX,
                        z: posZ,
                        yaw: nextFacingYaw,
                        radius: spec.attackRange + 0.4,
                        length: 0,
                        width: 0,
                        angleRad: 1.4,
                        progress: 0,
                        danger: false,
                      },
                    ]),
                  );
                } else if (curEnemy.archetype === 'caster') {
                  commands.spawn(
                    Game.Command.spawn([
                      Telegraph,
                      {
                        ownerEntityId: eId,
                        shape: 'line',
                        x: posX,
                        z: posZ,
                        yaw: nextFacingYaw,
                        radius: 0,
                        length: spec.attackRange,
                        width: 1.0,
                        angleRad: 0,
                        progress: 0,
                        danger: false,
                      },
                    ]),
                  );
                } else if (curEnemy.archetype === 'sentinel') {
                  commands.spawn(
                    Game.Command.spawn([
                      Telegraph,
                      {
                        ownerEntityId: eId,
                        shape: 'cone',
                        x: posX,
                        z: posZ,
                        yaw: nextFacingYaw,
                        radius: spec.attackRange + 0.45,
                        length: 0,
                        width: 0,
                        angleRad: 1.65,
                        progress: 0,
                        danger: false,
                      },
                    ]),
                  );
                } else if (curEnemy.archetype === 'boss') {
                  if (pattern === 0) {
                    // Boss Pattern 0: Sweeping Cleave Cone
                    commands.spawn(
                      Game.Command.spawn([
                        Telegraph,
                        {
                          ownerEntityId: eId,
                          shape: 'cone',
                          x: posX,
                          z: posZ,
                          yaw: nextFacingYaw,
                          radius: spec.attackRange + 0.6,
                          length: 0,
                          width: 0,
                          angleRad: 2.1,
                          progress: 0,
                          danger: false,
                        },
                      ]),
                    );
                  } else if (pattern === 1) {
                    // Boss Pattern 1: Shatter Leap Slam at Hero's locked position
                    commands.spawn(
                      Game.Command.spawn([
                        Telegraph,
                        {
                          ownerEntityId: eId,
                          shape: 'circle',
                          x: nextTargetX,
                          z: nextTargetZ,
                          yaw: 0,
                          radius: spec.leapRadius,
                          length: 0,
                          width: 0,
                          angleRad: 0,
                          progress: 0,
                          danger: false,
                        },
                      ]),
                    );
                  } else if (pattern === 2) {
                    // Boss Pattern 2: 5-Bolt Void Fan
                    commands.spawn(
                      Game.Command.spawn([
                        Telegraph,
                        {
                          ownerEntityId: eId,
                          shape: 'cone',
                          x: posX,
                          z: posZ,
                          yaw: nextFacingYaw,
                          radius: 10.5,
                          length: 0,
                          width: 0,
                          angleRad: 1.2,
                          progress: 0,
                          danger: false,
                        },
                      ]),
                    );
                  } else {
                    // Boss Pattern 3 (Phase 2): Cross-Arena Rift Beam Lanes (2 orthogonal beams through target)
                    const halfLen = spec.beamLength * 0.5;
                    const yawA = nextFacingYaw;
                    const yawB = nextFacingYaw + Math.PI * 0.5;
                    const dirAx = Ops.sin(yawA);
                    const dirAz = Ops.cos(yawA);
                    const dirBx = Ops.sin(yawB);
                    const dirBz = Ops.cos(yawB);
                    commands.spawn(
                      Game.Command.spawn([
                        Telegraph,
                        {
                          ownerEntityId: eId,
                          shape: 'line',
                          x: nextTargetX - dirAx * halfLen,
                          z: nextTargetZ - dirAz * halfLen,
                          yaw: yawA,
                          radius: 0,
                          length: spec.beamLength,
                          width: spec.beamWidth,
                          angleRad: 0,
                          progress: 0,
                          danger: false,
                        },
                      ]),
                    );
                    commands.spawn(
                      Game.Command.spawn([
                        Telegraph,
                        {
                          ownerEntityId: eId,
                          shape: 'line',
                          x: nextTargetX - dirBx * halfLen,
                          z: nextTargetZ - dirBz * halfLen,
                          yaw: yawB,
                          radius: 0,
                          length: spec.beamLength,
                          width: spec.beamWidth,
                          angleRad: 0,
                          progress: 0,
                          danger: false,
                        },
                      ]),
                    );
                  }
                }
              }
            } else {
              // Archetype-specific deterministic steering movement.
              const maxSpeed = spec.moveSpeed * speedScale;
              const selfPos: Vec3Like = { x: posX, y: 0, z: posZ };
              const selfVel: Vec3Like = { x: curVel.vx, y: 0, z: curVel.vz };
              const heroPos: Vec3Like = { x: heroX, y: 0, z: heroZ };

              const neighbors: Vec3Like[] = [];
              for (let n = 0; n < livingPositions.length; n++) {
                const entry = livingPositions[n]!;
                if (entry.id !== eId) neighbors.push(entry.pos);
              }

              let steer: Vec3Like;
              if (curEnemy.archetype === 'caster') {
                if (dist < spec.preferredRange * 0.72) {
                  steer = steerFlee(selfPos, selfVel, heroPos, maxSpeed, spec.preferredRange);
                } else if (dist > spec.preferredRange * 1.12) {
                  steer = steerArrive(selfPos, selfVel, heroPos, maxSpeed, 2.5);
                } else {
                  // Orbit laterally at preferred casting distance.
                  const tangentX = -dirToHero.dirZ * nextStrafeSign;
                  const tangentZ = dirToHero.dirX * nextStrafeSign;
                  steer = { x: tangentX * maxSpeed * 0.7, y: 0, z: tangentZ * maxSpeed * 0.7 };
                }
              } else if (curEnemy.archetype === 'stalker') {
                const flankX = heroX - dirToHero.dirZ * nextStrafeSign * 1.1;
                const flankZ = heroZ + dirToHero.dirX * nextStrafeSign * 1.1;
                steer = steerSeek(selfPos, selfVel, { x: flankX, y: 0, z: flankZ }, maxSpeed);
              } else {
                steer = steerSeek(selfPos, selfVel, heroPos, maxSpeed);
              }

              const sep = steerSeparate(selfPos, neighbors, curCol.radius * 2.5, maxSpeed * 1.4);
              const desiredVx = curVel.vx + (steer.x + sep.x) * dt * 6;
              const desiredVz = curVel.vz + (steer.z + sep.z) * dt * 6;
              const desiredLen = Math.sqrt(desiredVx * desiredVx + desiredVz * desiredVz);
              if (desiredLen > maxSpeed && desiredLen > 1e-6) {
                vx = (desiredVx / desiredLen) * maxSpeed;
                vz = (desiredVz / desiredLen) * maxSpeed;
              } else {
                vx = desiredVx;
                vz = desiredVz;
              }

              const moved = resolveArenaMovement(
                posX + vx * dt,
                posZ + vz * dt,
                curCol.radius,
                tuning.arena,
                openGates,
                pillars,
                pillarHash,
              );
              posX = moved.x;
              posZ = moved.z;
            }
          }
        } else if (st._tag === 'Windup') {
          nextPhaseUnits += unitStep;
          const progress = Math.min(1, nextPhaseUnits / Math.max(1, nextPhaseTargetUnits));
          updateTelegraphProgressOwnedBy(eId, progress, progress >= 0.65);

          if (nextPhaseUnits >= nextPhaseTargetUnits) {
            const actUnits = secondsToPhaseUnits(spec.activeSec, normalUnits);
            const actRes = batch.state.transition(idx, {
              from: 'Windup',
              to: 'Active',
              data: { pattern: st.pattern },
            });
            if (actRes.ok) {
              nextPhaseUnits = 0;
              nextPhaseTargetUnits = actUnits;
              nextHitHero = false;
              updateTelegraphProgressOwnedBy(eId, 1, true);
            }
          }
        } else if (st._tag === 'Active') {
          nextPhaseUnits += unitStep;
          updateTelegraphProgressOwnedBy(eId, 1, true);

          if (!nextHitHero) {
            const fwdX = Ops.sin(nextFacingYaw);
            const fwdZ = Ops.cos(nextFacingYaw);

            if (curEnemy.archetype === 'stalker') {
              // Forward melee slash lunge.
              const lunge = resolveArenaMovement(
                posX + fwdX * 3.2 * speedScale * dt,
                posZ + fwdZ * 3.2 * speedScale * dt,
                curCol.radius,
                tuning.arena,
                openGates,
                pillars,
                pillarHash,
              );
              posX = lunge.x;
              posZ = lunge.z;
              if (
                isTargetInMeleeArc(
                  posX,
                  posZ,
                  fwdX,
                  fwdZ,
                  heroX,
                  heroZ,
                  heroRadius,
                  spec.attackRange + 0.4,
                  0.7,
                )
              ) {
                nextHitHero = true;
                strikeHero(spec.damage);
              }
            } else if (curEnemy.archetype === 'caster') {
              nextHitHero = true;
              spawnEnemyProjectile(
                posX + fwdX * 0.8,
                posZ + fwdZ * 0.8,
                fwdX,
                fwdZ,
                spec.projectileSpeed,
                spec.damage,
                spec.poiseDamage,
              );
            } else if (curEnemy.archetype === 'sentinel') {
              if (
                isTargetInMeleeArc(
                  posX,
                  posZ,
                  fwdX,
                  fwdZ,
                  heroX,
                  heroZ,
                  heroRadius,
                  spec.attackRange + 0.45,
                  0.82,
                )
              ) {
                nextHitHero = true;
                strikeHero(spec.damage);
              }
            } else if (curEnemy.archetype === 'boss') {
              if (st.pattern === 0) {
                // Sweeping Cleave Cone
                if (
                  isTargetInMeleeArc(
                    posX,
                    posZ,
                    fwdX,
                    fwdZ,
                    heroX,
                    heroZ,
                    heroRadius,
                    spec.attackRange + 0.6,
                    1.05,
                  )
                ) {
                  nextHitHero = true;
                  strikeHero(spec.damage);
                }
              } else if (st.pattern === 1) {
                // Shatter Leap Slam: leap directly to locked target and slam AoE.
                const leaped = resolveArenaMovement(
                  nextTargetX,
                  nextTargetZ,
                  curCol.radius,
                  tuning.arena,
                  openGates,
                  pillars,
                  pillarHash,
                );
                posX = leaped.x;
                posZ = leaped.z;
                nextHitHero = true;
                const sdx = heroX - posX;
                const sdz = heroZ - posZ;
                const slamR = spec.leapRadius + heroRadius;
                if (sdx * sdx + sdz * sdz <= slamR * slamR) {
                  strikeHero(Math.round(spec.damage * 1.15));
                }
              } else if (st.pattern === 2) {
                // 5-Bolt Void Fan
                nextHitHero = true;
                for (let b = 0; b < BOSS_VOID_FAN_OFFSETS.length; b++) {
                  const boltYaw = nextFacingYaw + BOSS_VOID_FAN_OFFSETS[b]!;
                  const bx = Ops.sin(boltYaw);
                  const bz = Ops.cos(boltYaw);
                  spawnEnemyProjectile(
                    posX + bx * 1.3,
                    posZ + bz * 1.3,
                    bx,
                    bz,
                    spec.projectileSpeed,
                    Math.round(spec.damage * 0.78),
                    spec.poiseDamage * 0.5,
                  );
                }
              } else {
                // Phase 2 Cross-Arena Rift Beam Lanes
                nextHitHero = true;
                const halfLen = spec.beamLength * 0.5;
                const yawA = nextFacingYaw;
                const yawB = nextFacingYaw + Math.PI * 0.5;
                const beamA = {
                  shape: 'line' as const,
                  x: nextTargetX - Ops.sin(yawA) * halfLen,
                  z: nextTargetZ - Ops.cos(yawA) * halfLen,
                  yaw: yawA,
                  radius: 0,
                  length: spec.beamLength,
                  width: spec.beamWidth,
                  angleRad: 0,
                };
                const beamB = {
                  shape: 'line' as const,
                  x: nextTargetX - Ops.sin(yawB) * halfLen,
                  z: nextTargetZ - Ops.cos(yawB) * halfLen,
                  yaw: yawB,
                  radius: 0,
                  length: spec.beamLength,
                  width: spec.beamWidth,
                  angleRad: 0,
                };
                if (
                  isPointInTelegraph(heroX, heroZ, beamA, heroRadius) ||
                  isPointInTelegraph(heroX, heroZ, beamB, heroRadius)
                ) {
                  strikeHero(Math.round(spec.damage * 1.2));
                }
              }
            }
          }

          if (nextPhaseUnits >= nextPhaseTargetUnits) {
            despawnTelegraphsOwnedBy(eId);
            const recUnits = secondsToPhaseUnits(spec.recoverySec * bossCadenceMult, normalUnits);
            const recRes = batch.state.transition(idx, { from: 'Active', to: 'Recovery' });
            if (recRes.ok) {
              nextPhaseUnits = 0;
              nextPhaseTargetUnits = recUnits;
            }
          }
        } else if (st._tag === 'Recovery') {
          nextPhaseUnits += unitStep;
          if (nextPhaseUnits >= nextPhaseTargetUnits) {
            const doneRes = batch.state.transition(idx, { from: 'Recovery', to: 'Chase' });
            if (doneRes.ok) {
              nextPhaseUnits = 0;
              nextPhaseTargetUnits = 1;
              nextCooldownUnits = secondsToPhaseUnits(spec.cooldownSec * bossCadenceMult, normalUnits);
              nextAttackPattern = curEnemy.attackPattern + 1;
              nextStrafeSign = curEnemy.strafeSign === 1 ? -1 : 1;
            }
          }
        }

        batch.velocity[idx] = { vx, vy: 0, vz };
        batch.enemy[idx] = {
          ...curEnemy,
          facingYaw: nextFacingYaw,
          attackPattern: nextAttackPattern,
          phaseUnits: nextPhaseUnits,
          phaseTargetUnits: nextPhaseTargetUnits,
          cooldownUnits: nextCooldownUnits,
          hitHeroThisSwing: nextHitHero,
          targetX: nextTargetX,
          targetZ: nextTargetZ,
          strafeSign: nextStrafeSign,
        };
        batch.transform[idx] = {
          position: { x: posX, y: curTf.position.y, z: posZ },
          rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, nextFacingYaw),
          scale: curTf.scale,
        };
      });
    },
  );

  return {
    StepZoneAndBossDirector,
    StepEnemiesAndBoss,
  };
}
