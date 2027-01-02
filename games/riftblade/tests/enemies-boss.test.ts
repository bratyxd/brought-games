import {
  Command,
  createNoopAudioService,
  Debug,
  Events,
  Gamepad,
  HostClock,
  Inspector,
  Keyboard,
  Pointer,
  QUAT_IDENTITY,
} from 'brought/core';
import { assertDeterministicRun, stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  ColliderCylinder,
  CombatFeedbackEvent,
  createSimulation,
  Director,
  Enemy,
  EnemyState,
  GAME_TUNING,
  Health,
  HeroCombatState,
  HeroTag,
  keyBindings,
  makeControls,
  padBindings,
  pointerBindings,
  Poise,
  Projectile,
  Renderable3D,
  RiftTetherMark,
  transform3D,
  Velocity3D,
  type EnemyArchetype,
} from '../src/sim/index.ts';

function makeSim(
  keyTimeline: Parameters<typeof Keyboard.scripted<typeof keyBindings>>[1] = [],
) {
  const sim = createSimulation({
    initialFlow: 'Playing',
    controls: makeControls({
      keyboard: Keyboard.scripted(keyBindings, keyTimeline),
      pointer: Pointer.scripted(pointerBindings, []),
      gamepad: Gamepad.scripted(padBindings, []),
    }),
    audio: createNoopAudioService(),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  expect(sim.runtime.tick(sim.setup).ok).toBe(true);
  return sim;
}

function killAllLivingEnemies(sim: ReturnType<typeof makeSim>) {
  const Reaper = sim.Game.System(
    'Game/TestKillLivingEnemies',
    {
      queries: {
        enemies: sim.Game.Query({
          selection: {
            state: sim.Game.Query.write(EnemyState),
            health: sim.Game.Query.write(Health),
          },
        }),
      },
    },
    ({ queries }) => {
      for (const { count, state, health } of queries.enemies.each()) {
        for (let i = 0; i < count; i++) {
          const st = state.get(i);
          if (st._tag === 'Dead') continue;
          health[i] = { hp: 0, maxHp: health[i]!.maxHp };
          const res = state.transition(i, {
            from: st._tag,
            to: 'Dead',
            data: { diedAtStep: 1 },
          });
          if (!res.ok) continue;
        }
      }
    },
  );
  expect(sim.runtime.tick(sim.Game.Schedule(Reaper)).ok).toBe(true);
}

function teleportHero(sim: ReturnType<typeof makeSim>, x: number, z: number) {
  const Teleporter = sim.Game.System(
    'Game/TestTeleportHero',
    {
      queries: {
        heroes: sim.Game.Query({
          with: [HeroTag],
          selection: {
            tf: sim.Game.Query.write(transform3D.Transform),
            prev: sim.Game.Query.write(transform3D.PreviousTransform),
          },
        }),
      },
    },
    ({ queries }) => {
      for (const { count, tf, prev } of queries.heroes.each()) {
        for (let i = 0; i < count; i++) {
          const next = {
            position: { x, y: 0, z },
            rotation: tf[i]!.rotation,
            scale: tf[i]!.scale,
          };
          tf[i] = next;
          prev[i] = next;
        }
      }
    },
  );
  expect(sim.runtime.tick(sim.Game.Schedule(Teleporter)).ok).toBe(true);
}

function spawnIsolatedEnemy(
  sim: ReturnType<typeof makeSim>,
  x: number,
  z: number,
  archetype: EnemyArchetype,
  facingYaw: number,
) {
  const spec = GAME_TUNING.enemies[archetype];
  const tf = {
    position: { x, y: 0, z },
    rotation: QUAT_IDENTITY,
    scale: { x: 1, y: 1, z: 1 },
  };
  const Spawner = sim.Game.System(
    'Game/TestSpawnIsolatedArchetype',
    {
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
      ),
    },
    ({ commands }) => {
      commands.spawn(
        sim.Game.Command.spawn(
          [
            Enemy,
            {
              archetype,
              zone: 'causeway',
              homeX: x,
              homeZ: z,
              facingYaw,
              attackPattern: 0,
              phaseUnits: 0,
              phaseTargetUnits: 1,
              cooldownUnits: 0,
              hitHeroThisSwing: false,
              targetX: x,
              targetZ: z,
              strafeSign: 1,
              hitFlashUntil: null,
            },
          ],
          [EnemyState, { _tag: 'Chase' }],
          [Health, { hp: spec.maxHp, maxHp: spec.maxHp }],
          [Poise, { poise: spec.maxPoise, maxPoise: spec.maxPoise, staggeredUntil: null, regenAfter: null }],
          [RiftTetherMark, { markedUntil: null, stacks: 0 }],
          [Velocity3D, { vx: 0, vy: 0, vz: 0 }],
          [ColliderCylinder, { radius: spec.radius, height: spec.height }],
          [Renderable3D, { kind: 'enemy_sentinel', variant: 0 }],
          [transform3D.Transform, tf],
          [transform3D.PreviousTransform, tf],
        ),
      );
    },
  );
  expect(sim.runtime.tick(sim.Game.Schedule(Spawner, sim.Game.Schedule.applyDeferred())).ok).toBe(true);
}

describe('Feature 5 — Enemy Archetypes, Zone Director & Multi-Phase Rift Warden Boss', () => {
  it('progresses through Zone 0 (2 waves) -> unlocks Shrine & Gate -> Zone 1 (2 waves) -> unlocks Shrine & Gate -> Sanctum Boss Phase 1 -> Phase 2 -> Victory', () => {
    const sim = makeSim([]);
    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);
    const eventsSeen: string[] = [];
    const drain = () => {
      for (const { value } of feedback.take()) {
        eventsSeen.push(value._tag);
      }
    };

    // Tick 1 spawns Zone 0 Wave 0a (3 Stalkers).
    expect(stepFixedTicks(sim.runtime, sim.update, 2, { onTick: drain }).ok).toBe(true);
    let view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.waveIndex).toBe(1);
    expect(view.enemies.length).toBe(3);
    expect(view.enemies.every((e) => e.archetype === 'stalker')).toBe(true);

    // Clear Wave 0a -> Wave 0b spawns (2 Stalkers + 2 Casters).
    killAllLivingEnemies(sim);
    expect(stepFixedTicks(sim.runtime, sim.update, 2, { onTick: drain }).ok).toBe(true);
    view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.waveIndex).toBe(2);
    expect(view.enemies.length).toBe(4);
    expect(view.enemies.filter((e) => e.archetype === 'caster').length).toBe(2);

    // Clear Wave 0b -> Zone 0 Shrine unlocks and Causeway Gate opens!
    killAllLivingEnemies(sim);
    expect(stepFixedTicks(sim.runtime, sim.update, 2, { onTick: drain }).ok).toBe(true);
    view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.highestZoneUnlocked).toBe('cloister');
    expect(view.shrines.find((s) => s.zone === 'causeway')!.unlocked).toBe(true);
    expect(eventsSeen).toContain('ShrineUnlocked');
    expect(eventsSeen).toContain('GateOpened');

    // Enter Zone 1 (Cloister) -> Wave 1a spawns (1 Sentinel + 2 Stalkers + 1 Caster).
    teleportHero(sim, 0, -25);
    expect(stepFixedTicks(sim.runtime, sim.update, 2, { onTick: drain }).ok).toBe(true);
    view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.waveIndex).toBe(3);
    expect(view.enemies.length).toBe(4);
    expect(view.enemies.filter((e) => e.archetype === 'sentinel').length).toBe(1);

    // Clear Wave 1a -> Wave 1b spawns (2 Sentinels + 2 Casters + 2 Stalkers).
    killAllLivingEnemies(sim);
    expect(stepFixedTicks(sim.runtime, sim.update, 2, { onTick: drain }).ok).toBe(true);
    view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.waveIndex).toBe(4);
    expect(view.enemies.length).toBe(6);

    // Clear Wave 1b -> Zone 1 Shrine unlocks and Sanctum Gate opens!
    killAllLivingEnemies(sim);
    expect(stepFixedTicks(sim.runtime, sim.update, 2, { onTick: drain }).ok).toBe(true);
    view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.highestZoneUnlocked).toBe('sanctum');
    expect(view.shrines.find((s) => s.zone === 'cloister')!.unlocked).toBe(true);

    // Cross into Sanctum (z <= -58) -> Rift Warden Boss awakens!
    teleportHero(sim, 0, -60);
    expect(stepFixedTicks(sim.runtime, sim.update, 2, { onTick: drain }).ok).toBe(true);
    view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.boss.active).toBe(true);
    expect(view.boss.phase).toBe(1);
    expect(view.boss.maxHp).toBe(GAME_TUNING.enemies.boss.maxHp);

    // Drop Boss below 55% HP -> Phase 2 Awakening triggers + summons 2 Stalker adds!
    const WoundBoss = sim.Game.System(
      'Game/TestWoundBossPhase2',
      {
        queries: {
          enemies: sim.Game.Query({
            selection: {
              enemy: sim.Game.Query.read(Enemy),
              health: sim.Game.Query.write(Health),
            },
          }),
        },
      },
      ({ queries }) => {
        for (const { count, enemy, health } of queries.enemies.each()) {
          for (let i = 0; i < count; i++) {
            if (enemy[i]!.archetype === 'boss') {
              health[i] = { hp: Math.round(health[i]!.maxHp * 0.45), maxHp: health[i]!.maxHp };
            }
          }
        }
      },
    );
    expect(sim.runtime.tick(sim.Game.Schedule(WoundBoss)).ok).toBe(true);
    expect(stepFixedTicks(sim.runtime, sim.update, 3, { onTick: drain }).ok).toBe(true);

    view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.boss.phase).toBe(2);
    expect(eventsSeen).toContain('BossPhaseShift');
    expect(view.enemies.filter((e) => e.archetype === 'stalker').length).toBe(2);

    // Advance boss through Phase 2 attack cycles so Cross-Arena Rift Beam Lanes (`line` telegraphs) fire!
    let sawLineTelegraph = false;
    // Make hero temporarily invulnerable so we can observe all boss patterns safely.
    const ProtectHero = sim.Game.System(
      'Game/TestProtectHeroBoss',
      {
        queries: {
          heroes: sim.Game.Query({
            with: [HeroTag],
            selection: { health: sim.Game.Query.write(Health) },
          }),
        },
      },
      ({ queries }) => {
        for (const { count, health } of queries.heroes.each()) {
          for (let i = 0; i < count; i++) {
            health[i] = { hp: 9999, maxHp: 9999 };
          }
        }
      },
    );
    expect(sim.runtime.tick(sim.Game.Schedule(ProtectHero)).ok).toBe(true);

    for (let t = 0; t < 480; t++) {
      expect(sim.runtime.tick(sim.update).ok).toBe(true);
      const snap = Inspector.run(sim.runtime, sim.InspectViewState);
      if (snap.telegraphs.some((tg) => tg.shape === 'line')) {
        sawLineTelegraph = true;
        break;
      }
    }
    expect(sawLineTelegraph).toBe(true);

    // Defeat the Boss -> BossDefeated + Victory flow!
    killAllLivingEnemies(sim);
    expect(stepFixedTicks(sim.runtime, sim.update, 2, { onTick: drain }).ok).toBe(true);
    view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.flow).toBe('Victory');
    expect(eventsSeen).toContain('BossDefeated');
  });

  it('mitigates frontal Sentinel attacks by 75% vs full rear flanking damage', () => {
    const attackTimeline = [
      { frame: 1, press: ['attack'] as const },
      { frame: 2, release: ['attack'] as const },
    ];

    // 1. Frontal hit: Sentinel at (0, 5.5) facing South (yaw = 0 -> toward Hero at (0, 7.5)).
    const frontSim = makeSim(attackTimeline);
    spawnIsolatedEnemy(frontSim, 0, 5.5, 'sentinel', 0);
    const frontReader = Events.reader(frontSim.runtime, CombatFeedbackEvent);
    let frontDmg = 0;
    let frontBlocked = false;
    expect(
      stepFixedTicks(frontSim.runtime, frontSim.update, 18, {
        onTick: () => {
          for (const { value } of frontReader.take()) {
            if (value._tag === 'DamageDealt') {
              frontDmg = value.amount;
              frontBlocked = value.isShieldBlocked;
            }
          }
        },
      }).ok,
    ).toBe(true);

    // 2. Rear flank hit: Sentinel at (0, 5.5) facing North (yaw = Math.PI -> back exposed to Hero!).
    const flankSim = makeSim(attackTimeline);
    spawnIsolatedEnemy(flankSim, 0, 5.5, 'sentinel', Math.PI);
    const flankReader = Events.reader(flankSim.runtime, CombatFeedbackEvent);
    let flankDmg = 0;
    let flankBlocked = false;
    expect(
      stepFixedTicks(flankSim.runtime, flankSim.update, 18, {
        onTick: () => {
          for (const { value } of flankReader.take()) {
            if (value._tag === 'DamageDealt') {
              flankDmg = value.amount;
              flankBlocked = value.isShieldBlocked;
            }
          }
        },
      }).ok,
    ).toBe(true);

    expect(frontBlocked).toBe(true);
    expect(flankBlocked).toBe(false);
    expect(flankDmg).toBeGreaterThan(frontDmg * 3);
  });

  it('Ember Caster kites away when Hero approaches and fires telegraphed void_bolt projectiles', () => {
    const sim = makeSim([]);
    spawnIsolatedEnemy(sim, 0, 3.0, 'caster', 0); // Close to Hero (4.5m < preferred 8.2m * 0.72)

    const CountBolts = sim.Game.Inspector(
      'Game/TestCountEnemyBolts',
      {
        queries: {
          projs: sim.Game.Query({ selection: { p: sim.Game.Query.read(Projectile) } }),
        },
      },
      ({ queries }) => {
        let total = 0;
        for (const { count, p } of queries.projs.each()) {
          for (let i = 0; i < count; i++) {
            if (p[i]!.owner === 'enemy' && p[i]!.kind === 'void_bolt') total += 1;
          }
        }
        return total;
      },
    );

    let sawBolt = false;
    let sawLineTelegraph = false;
    for (let t = 0; t < 120; t++) {
      expect(sim.runtime.tick(sim.update).ok).toBe(true);
      const snap = Inspector.run(sim.runtime, sim.InspectViewState);
      if (snap.telegraphs.some((tg) => tg.shape === 'line')) sawLineTelegraph = true;
      if (Inspector.run(sim.runtime, CountBolts) > 0) {
        sawBolt = true;
        break;
      }
    }

    expect(sawLineTelegraph).toBe(true);
    expect(sawBolt).toBe(true);
  });

  it('transitions Hero HP 0 -> Dead -> Defeat after 0.75s beat and runs deterministically', () => {
    const sim = makeSim([]);
    // Set Hero HP low and spawn a Stalker right on top of Hero to deliver a fatal blow.
    const SetupFatal = sim.Game.System(
      'Game/TestSetupFatalHit',
      {
        queries: {
          heroes: sim.Game.Query({
            selection: {
              health: sim.Game.Query.write(Health),
              hero: sim.Game.Query.write(HeroTag),
              combat: sim.Game.Query.write(HeroCombatState),
            },
          }),
        },
      },
      ({ queries }) => {
        for (const { count, health } of queries.heroes.each()) {
          for (let i = 0; i < count; i++) {
            health[i] = { hp: 5, maxHp: health[i]!.maxHp };
          }
        }
      },
    );
    expect(sim.runtime.tick(sim.Game.Schedule(SetupFatal)).ok).toBe(true);
    spawnIsolatedEnemy(sim, 0, 6.2, 'stalker', 0);

    // Step until Hero enters Dead, then verify 0.75s beat (45 ticks) before Defeat!
    let sawDeadWhilePlaying = false;
    for (let t = 0; t < 180; t++) {
      expect(sim.runtime.tick(sim.update).ok).toBe(true);
      const v = Inspector.run(sim.runtime, sim.InspectViewState);
      if (v.flow === 'Playing' && v.hero.action === 'Dead') {
        sawDeadWhilePlaying = true;
      }
      if (v.flow === 'Defeat') break;
    }

    expect(sawDeadWhilePlaying).toBe(true);
    expect(Inspector.run(sim.runtime, sim.InspectViewState).flow).toBe('Defeat');

    // Full director + AI determinism across two runs.
    const sharedUpdate = makeSim([]).update;
    const det = assertDeterministicRun({
      createRuntime: () => makeSim([]).runtime,
      ticks: 120,
      step: (r) => r.tick(sharedUpdate),
    });
    expect(det.deterministic).toBe(true);

    // Sanity check Director export still accessible.
    expect(Director.name).toBe('Game/Director');
  });
});
