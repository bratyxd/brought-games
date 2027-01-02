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
  deadlineAfter,
  Enemy,
  EnemyState,
  GAME_TUNING,
  gameClock,
  Health,
  HeroTag,
  keyBindings,
  makeControls,
  padBindings,
  PlayerProgression,
  pointerBindings,
  Poise,
  Renderable3D,
  RiftTetherMark,
  Telegraph,
  transform3D,
  Velocity3D,
  type EnemyArchetype,
  type RuneId,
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

function spawnEnemyWithState(
  sim: ReturnType<typeof makeSim>,
  opts: {
    readonly x: number;
    readonly z: number;
    readonly archetype?: EnemyArchetype;
    readonly hp?: number;
    readonly poise?: number;
    readonly stateTag?: 'Idle' | 'Windup';
    readonly phaseUnits?: number;
    readonly phaseTargetUnits?: number;
    readonly withTelegraph?: boolean;
  },
) {
  const archetype = opts.archetype ?? 'stalker';
  const spec = GAME_TUNING.enemies[archetype];
  const tf = {
    position: { x: opts.x, y: 0, z: opts.z },
    rotation: QUAT_IDENTITY,
    scale: { x: 1, y: 1, z: 1 },
  };
  let spawnedId = 0;

  const Spawner = sim.Game.System(
    'Game/TestSpawnChronoEnemy',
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
              homeX: opts.x,
              homeZ: opts.z,
              facingYaw: 0,
              attackPattern: 0,
              phaseUnits: opts.phaseUnits ?? 0,
              phaseTargetUnits: opts.phaseTargetUnits ?? 90,
              cooldownUnits: 0,
              hitHeroThisSwing: false,
              targetX: 0,
              targetZ: 7.5,
              strafeSign: 1,
              hitFlashUntil: null,
            },
          ],
          [
            EnemyState,
            opts.stateTag === 'Windup' ? { _tag: 'Windup', pattern: 0 } : { _tag: 'Idle' },
          ],
          [Health, { hp: opts.hp ?? spec.maxHp, maxHp: opts.hp ?? spec.maxHp }],
          [
            Poise,
            {
              poise: opts.poise ?? spec.maxPoise,
              maxPoise: spec.maxPoise,
              staggeredUntil: null,
              regenAfter: null,
            },
          ],
          [RiftTetherMark, { markedUntil: null, stacks: 0 }],
          [Velocity3D, { vx: 0, vy: 0, vz: 0 }],
          [ColliderCylinder, { radius: spec.radius, height: spec.height }],
          [Renderable3D, { kind: 'enemy_stalker', variant: 0 }],
          [transform3D.Transform, tf],
          [transform3D.PreviousTransform, tf],
        ),
      );
    },
  );
  expect(sim.runtime.tick(sim.Game.Schedule(Spawner, sim.Game.Schedule.applyDeferred())).ok).toBe(true);

  const view = Inspector.run(sim.runtime, sim.InspectViewState);
  spawnedId = view.enemies[view.enemies.length - 1]!.id;

  if (opts.withTelegraph) {
    const SpawnTg = sim.Game.System(
      'Game/TestSpawnDangerTelegraph',
      {
        commands: Command.allow(Command.spawns(Telegraph)),
      },
      ({ commands }) => {
        commands.spawn(
          sim.Game.Command.spawn([
            Telegraph,
            {
              ownerEntityId: spawnedId,
              shape: 'circle',
              x: 0,
              z: 7.5,
              yaw: 0,
              radius: 2.8,
              length: 0,
              width: 0,
              angleRad: 0,
              progress: 0.85,
              danger: true,
            },
          ]),
        );
      },
    );
    expect(sim.runtime.tick(sim.Game.Schedule(SpawnTg, sim.Game.Schedule.applyDeferred())).ok).toBe(true);
  }
  return spawnedId;
}

function setupHeroForChrono(
  sim: ReturnType<typeof makeSim>,
  opts: {
    readonly aether?: number;
    readonly dashCharges?: number;
    readonly putCooldowns?: boolean;
    readonly runes?: readonly RuneId[];
  },
) {
  const Setup = sim.Game.System(
    'Game/TestSetupHeroChrono',
    {
      resources: { time: sim.Game.System.readResource(gameClock.Time) },
      queries: {
        heroes: sim.Game.Query({
          selection: {
            hero: sim.Game.Query.write(HeroTag),
            prog: sim.Game.Query.write(PlayerProgression),
          },
        }),
      },
    },
    ({ resources, queries }) => {
      const time = resources.time.get();
      for (const { count, hero, prog } of queries.heroes.each()) {
        for (let i = 0; i < count; i++) {
          const cur = hero[i]!;
          hero[i] = {
            ...cur,
            aether: opts.aether ?? cur.aether,
            dashCharges: opts.dashCharges ?? cur.dashCharges,
            throwCooldownUntil: opts.putCooldowns ? deadlineAfter(time, 5) : cur.throwCooldownUntil,
            warpCooldownUntil: opts.putCooldowns ? deadlineAfter(time, 5) : cur.warpCooldownUntil,
          };
          if (opts.runes !== undefined) {
            prog[i] = { ...prog[i]!, runes: [...opts.runes] };
          }
        }
      }
    },
  );
  expect(sim.runtime.tick(sim.Game.Schedule(Setup)).ok).toBe(true);
}

function readEnemyPhaseUnits(sim: ReturnType<typeof makeSim>): number {
  const Read = sim.Game.Inspector(
    'Game/TestReadPhaseUnits',
    {
      queries: {
        enemies: sim.Game.Query({ selection: { enemy: sim.Game.Query.read(Enemy) } }),
      },
    },
    ({ queries }) => {
      for (const { count, enemy } of queries.enemies.each()) {
        if (count > 0) return enemy[0]!.phaseUnits;
      }
      return -1;
    },
  );
  return Inspector.run(sim.runtime, Read);
}

describe('Feature 4 — Perfect-Dodge Chrono-Break, Poise Break & Rift Execution', () => {
  it('triggers Chrono-Break on dash through danger telegraph, slows enemy phaseUnits 1:3, refreshes cooldowns, restores Aether, and primes Rift Crit (with chrono_edge bonuses)', () => {
    const timeline = [
      { frame: 1, press: ['dash', 'move.right'] as const },
      { frame: 2, release: ['dash', 'move.right'] as const },
    ];
    const sim = makeSim(timeline);
    setupHeroForChrono(sim, {
      aether: 30,
      dashCharges: 1,
      putCooldowns: true,
      runes: ['chrono_edge'],
    });
    spawnEnemyWithState(sim, {
      x: 0,
      z: 5.5,
      archetype: 'stalker',
      hp: 300,
      stateTag: 'Windup',
      phaseUnits: 120,
      phaseTargetUnits: 180,
      withTelegraph: true,
    });

    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);
    let triggeredSec = 0;

    // Step 2 ticks -> Dash overlaps danger telegraph -> Chrono-Break triggers immediately!
    expect(
      stepFixedTicks(sim.runtime, sim.update, 2, {
        onTick: () => {
          for (const { value } of feedback.take()) {
            if (value._tag === 'ChronoBreakTriggered') triggeredSec = value.durationSec;
          }
        },
      }).ok,
    ).toBe(true);

    const view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.chrono.active).toBe(true);
    expect(view.chrono.triggerCount).toBe(1);
    expect(triggeredSec).toBeCloseTo(
      GAME_TUNING.chrono.durationSec * GAME_TUNING.runes.chrono_edge.durationMult,
      3,
    );
    // Cooldowns refreshed, Aether restored (+25), Rift Crit primed!
    expect(view.hero.dashCharges).toBe(GAME_TUNING.hero.dashMaxCharges);
    expect(view.blade.canThrow).toBe(true);
    expect(view.blade.canWarp).toBe(true);
    expect(view.hero.aether).toBeGreaterThanOrEqual(55);
    expect(view.hero.chronoCritReady).toBe(true);

    // Measure exact integer phaseUnits advance during Chrono-Break (1 unit/tick for 10 ticks).
    const unitsBeforeChrono = readEnemyPhaseUnits(sim);
    expect(stepFixedTicks(sim.runtime, sim.update, 10).ok).toBe(true);
    const unitsDuringChrono = readEnemyPhaseUnits(sim) - unitsBeforeChrono;
    expect(unitsDuringChrono).toBe(10 * GAME_TUNING.chrono.enemyTimeUnitsChrono);

    // Compare against an identical sim WITHOUT Chrono-Break over 10 ticks -> exact 1:3 ratio!
    const normalSim = makeSim([]);
    spawnEnemyWithState(normalSim, {
      x: 0,
      z: 5.5,
      archetype: 'stalker',
      hp: 300,
      stateTag: 'Windup',
      phaseUnits: 120,
      phaseTargetUnits: 180,
      withTelegraph: true,
    });
    const unitsBeforeNormal = readEnemyPhaseUnits(normalSim);
    expect(stepFixedTicks(normalSim.runtime, normalSim.update, 10).ok).toBe(true);
    const unitsDuringNormal = readEnemyPhaseUnits(normalSim) - unitsBeforeNormal;
    expect(unitsDuringNormal).toBe(10 * GAME_TUNING.chrono.enemyTimeUnitsNormal);
    expect(unitsDuringNormal).toBe(unitsDuringChrono * 3);

    // Wait for Chrono-Break (2.7s = 162 ticks) to expire cleanly.
    expect(stepFixedTicks(sim.runtime, sim.update, 160).ok).toBe(true);
    expect(Inspector.run(sim.runtime, sim.InspectViewState).chrono.active).toBe(false);

    // Determinism across independent runs.
    const sharedUpdate = makeSim([]).update;
    const det = assertDeterministicRun({
      createRuntime: () => {
        const s = makeSim(timeline);
        setupHeroForChrono(s, {
          aether: 30,
          dashCharges: 1,
          putCooldowns: true,
          runes: ['chrono_edge'],
        });
        spawnEnemyWithState(s, {
          x: 0,
          z: 5.5,
          archetype: 'stalker',
          hp: 300,
          stateTag: 'Windup',
          phaseUnits: 120,
          phaseTargetUnits: 180,
          withTelegraph: true,
        });
        return s.runtime;
      },
      ticks: 40,
      step: (r) => r.tick(sharedUpdate),
    });
    expect(det.deterministic).toBe(true);
  });

  it('depletes enemy Poise into Staggered, cancels active telegraphs, executes shockwave Rift Execution + Flask refill, and regenerates Poise after delay', () => {
    // 1. Charged Rift Cleave (68 Poise) shatters a 45-Poise Stalker and cancels its active telegraph!
    const cleaveTimeline = [
      { frame: 1, press: ['attack'] as const },
      { frame: 24, release: ['attack'] as const },
      // Second Charged Rift Cleave while Stalker is Staggered -> Rift Execution shockwave!
      { frame: 55, press: ['attack'] as const },
      { frame: 80, release: ['attack'] as const },
    ];
    const sim = makeSim(cleaveTimeline);

    // Primary target in front of hero with an active danger telegraph; secondary bystander within 4m shockwave radius.
    const primaryId = spawnEnemyWithState(sim, {
      x: 0,
      z: 5.2,
      archetype: 'stalker',
      hp: 400,
      stateTag: 'Windup',
      withTelegraph: true,
    });
    const bystanderId = spawnEnemyWithState(sim, {
      x: 2.5,
      z: 3.0,
      archetype: 'stalker',
      hp: 400,
      stateTag: 'Idle',
      withTelegraph: false,
    });

    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);
    let sawPoiseBreak = false;
    let sawExecute = false;
    const drain = () => {
      for (const { value } of feedback.take()) {
        if (value._tag === 'PoiseBreak') sawPoiseBreak = true;
        if (value._tag === 'RiftExecute') sawExecute = true;
      }
    };

    expect(Inspector.run(sim.runtime, sim.InspectViewState).telegraphs.length).toBe(1);

    // First Charged Cleave lands around tick 30 -> breaks Poise and cancels the active telegraph!
    expect(stepFixedTicks(sim.runtime, sim.update, 42, { onTick: drain }).ok).toBe(true);
    const staggeredView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(sawPoiseBreak).toBe(true);
    expect(staggeredView.telegraphs.length).toBe(0);
    expect(staggeredView.enemies.find((e) => e.id === primaryId)!.staggered).toBe(true);
    const bystanderHpBeforeExec = staggeredView.enemies.find((e) => e.id === bystanderId)!.hp;

    // Second Charged Cleave lands around tick 86 -> triggers Rift Execution shockwave hitting bystander & granting Flask progress!
    expect(stepFixedTicks(sim.runtime, sim.update, 55, { onTick: drain }).ok).toBe(true);
    const execView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(sawExecute).toBe(true);
    expect(execView.stats.executions).toBeGreaterThanOrEqual(1);
    expect(execView.hero.flaskProgress).toBeGreaterThan(0);
    expect(execView.enemies.find((e) => e.id === bystanderId)!.hp).toBeLessThan(bystanderHpBeforeExec);

    // 2. Partial poise damage regenerates after regenDelaySec (4.5s = 270 ticks).
    const regenSim = makeSim([
      { frame: 1, press: ['attack'] as const },
      { frame: 2, release: ['attack'] as const },
    ]);
    spawnEnemyWithState(regenSim, {
      x: 0,
      z: 5.2,
      archetype: 'sentinel',
      hp: 300,
      poise: 95,
      stateTag: 'Idle',
    });
    // Hit 1 deals 18 poise (reduced by sentinel shield to 5 poise -> poise drops below 95).
    expect(stepFixedTicks(regenSim.runtime, regenSim.update, 20).ok).toBe(true);
    const damagedPoise = Inspector.run(regenSim.runtime, regenSim.InspectViewState).enemies[0]!.poise;
    expect(damagedPoise).toBeLessThan(95);

    // Advance 310 ticks (>4.5s delay + regen) -> poise restores cleanly to maxPoise (95).
    expect(stepFixedTicks(regenSim.runtime, regenSim.update, 310).ok).toBe(true);
    const restoredPoise = Inspector.run(regenSim.runtime, regenSim.InspectViewState).enemies[0]!.poise;
    expect(restoredPoise).toBe(95);
  });
});
