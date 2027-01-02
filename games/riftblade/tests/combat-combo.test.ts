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
  keyBindings,
  makeControls,
  padBindings,
  PlayerProgression,
  pointerBindings,
  Poise,
  Projectile,
  Renderable3D,
  RiftTetherMark,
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

function spawnDummyEnemy(
  sim: ReturnType<typeof makeSim>,
  x: number,
  z: number,
  archetype: EnemyArchetype = 'stalker',
  hpOverride?: number,
) {
  const spec = GAME_TUNING.enemies[archetype];
  const tf = {
    position: { x, y: 0, z },
    rotation: QUAT_IDENTITY,
    scale: { x: 1, y: 1, z: 1 },
  };
  const Spawner = sim.Game.System(
    'Game/TestSpawnDummyEnemy',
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
              facingYaw: 0,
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
          [EnemyState, { _tag: 'Idle' }],
          [Health, { hp: hpOverride ?? spec.maxHp, maxHp: hpOverride ?? spec.maxHp }],
          [Poise, { poise: spec.maxPoise, maxPoise: spec.maxPoise, staggeredUntil: null, regenAfter: null }],
          [RiftTetherMark, { markedUntil: null, stacks: 0 }],
          [Velocity3D, { vx: 0, vy: 0, vz: 0 }],
          [ColliderCylinder, { radius: spec.radius, height: spec.height }],
          [
            Renderable3D,
            {
              kind:
                archetype === 'stalker'
                  ? 'enemy_stalker'
                  : archetype === 'caster'
                    ? 'enemy_caster'
                    : archetype === 'sentinel'
                      ? 'enemy_sentinel'
                      : 'boss_warden',
              variant: 0,
            },
          ],
          [transform3D.Transform, tf],
          [transform3D.PreviousTransform, tf],
        ),
      );
    },
  );
  expect(sim.runtime.tick(sim.Game.Schedule(Spawner, sim.Game.Schedule.applyDeferred())).ok).toBe(true);
}

function grantRunes(sim: ReturnType<typeof makeSim>, runes: readonly RuneId[]) {
  const Granter = sim.Game.System(
    'Game/TestGrantRunes',
    {
      queries: {
        heroes: sim.Game.Query({
          selection: { prog: sim.Game.Query.write(PlayerProgression) },
        }),
      },
    },
    ({ queries }) => {
      for (const { count, prog } of queries.heroes.each()) {
        for (let i = 0; i < count; i++) {
          prog[i] = { ...prog[i]!, runes: [...runes] };
        }
      }
    },
  );
  expect(sim.runtime.tick(sim.Game.Schedule(Granter)).ok).toBe(true);
}

describe('Feature 2 — 3-hit melee combo, Charged Rift Cleave, soft-aim, Gale Cleave & Iron Aegis', () => {
  it('chains 3-hit melee combo cleanly via ActionBuffer with forward lunge and scaling damage', () => {
    // Hit 1: windup 0.08 + active 0.10 + recovery 0.14 = 0.32s (~20 ticks).
    // Buffer Hit 2 at tick 18, Hit 3 at tick 40.
    const timeline = [
      { frame: 1, press: ['attack'] as const },
      { frame: 2, release: ['attack'] as const },
      { frame: 18, press: ['attack'] as const },
      { frame: 19, release: ['attack'] as const },
      { frame: 40, press: ['attack'] as const },
      { frame: 41, release: ['attack'] as const },
    ];
    const sim = makeSim(timeline);
    spawnDummyEnemy(sim, 0, 5.2, 'stalker', 500);

    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);
    const swings: number[] = [];
    const damages: number[] = [];

    const startZ = Inspector.run(sim.runtime, sim.InspectViewState).hero.z;

    expect(
      stepFixedTicks(sim.runtime, sim.update, 80, {
        onTick: () => {
          for (const { value } of feedback.take()) {
            if (value._tag === 'MeleeSwing') swings.push(value.comboStep);
            if (value._tag === 'DamageDealt') damages.push(value.amount);
          }
        },
      }).ok,
    ).toBe(true);

    expect(swings).toEqual([1, 2, 3]);
    expect(damages.length).toBe(3);
    // Scaling damage multipliers: 1.0 < 1.2 < 1.75
    expect(damages[1]!).toBeGreaterThan(damages[0]!);
    expect(damages[2]!).toBeGreaterThan(damages[1]!);

    // Forward lunge moved hero North (-Z).
    const endView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(endView.hero.z).toBeLessThan(startZ - 0.5);

    // Deterministic across independent runs.
    const sharedUpdate = makeSim([]).update;
    const det = assertDeterministicRun({
      createRuntime: () => {
        const s = makeSim(timeline);
        spawnDummyEnemy(s, 0, 5.2, 'stalker', 500);
        return s.runtime;
      },
      ticks: 80,
      step: (rt) => rt.tick(sharedUpdate),
    });
    expect(det.deterministic).toBe(true);
  });

  it('magnetizes attacks via soft-aim cone toward off-axis targets', () => {
    // Hero faces North (0, -1) at (0, 7.5); place enemy 25 deg East of North at (1.0, 5.5).
    const timeline = [
      { frame: 1, press: ['attack'] as const },
      { frame: 2, release: ['attack'] as const },
    ];
    const sim = makeSim(timeline);
    spawnDummyEnemy(sim, 1.0, 5.5, 'stalker', 200);

    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);
    let hitTarget = false;
    expect(
      stepFixedTicks(sim.runtime, sim.update, 25, {
        onTick: () => {
          for (const { value } of feedback.take()) {
            if (value._tag === 'DamageDealt') hitTarget = true;
          }
        },
      }).ok,
    ).toBe(true);

    expect(hitTarget).toBe(true);
    const view = Inspector.run(sim.runtime, sim.InspectViewState);
    // Hero yaw turned slightly East of PI toward (1.0, 5.5).
    expect(view.hero.yaw).not.toBeCloseTo(Math.PI, 2);
  });

  it('charges into Charged Rift Cleave (step 4) and fires piercing Gale Cleave wave hitting multiple enemies', () => {
    // Hold attack for >0.34s (21+ ticks) to trigger Charged Rift Cleave.
    const timeline = [
      { frame: 1, press: ['attack'] as const },
      { frame: 25, release: ['attack'] as const },
    ];
    const sim = makeSim(timeline);
    grantRunes(sim, ['gale_cleave']);

    // Place two distant enemies along North line (-Z) beyond melee reach (3.85) but inside Gale wave range (9.5).
    spawnDummyEnemy(sim, 0, 2.0, 'stalker', 200);
    spawnDummyEnemy(sim, 0, -0.5, 'stalker', 200);

    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);
    const swings: number[] = [];
    const hitIds = new Set<number>();

    // Confirm Charging state mid-charge.
    expect(stepFixedTicks(sim.runtime, sim.update, 10).ok).toBe(true);
    const midCharge = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(midCharge.hero.action).toBe('Charging');
    expect(midCharge.hero.chargeRatio).toBeGreaterThan(0.2);

    // Finish charge + cleave + let piercing wave travel through both enemies.
    expect(
      stepFixedTicks(sim.runtime, sim.update, 55, {
        onTick: () => {
          for (const { value } of feedback.take()) {
            if (value._tag === 'MeleeSwing') swings.push(value.comboStep);
            if (value._tag === 'DamageDealt') hitIds.add(value.targetId);
          }
        },
      }).ok,
    ).toBe(true);

    expect(swings).toContain(4);
    expect(hitIds.size).toBe(2);
  });

  it('grants iron_aegis hyper-armor (40% damage reduction and hitstun immunity) during Charged Rift Cleave', () => {
    const timeline = [
      { frame: 1, press: ['attack'] as const },
      { frame: 26, release: ['attack'] as const },
    ];
    const sim = makeSim(timeline);
    grantRunes(sim, ['iron_aegis']);

    // Advance until Charged Rift Cleave enters Attacking (around tick 22).
    expect(stepFixedTicks(sim.runtime, sim.update, 22).ok).toBe(true);
    const preHit = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(preHit.hero.action).toBe('Attacking');
    expect(preHit.hero.comboStep).toBe(4);
    const hpBefore = preHit.hero.hp;

    // Spawn an incoming enemy void_bolt flying straight into the Hero during Charged Cleave.
    const SpawnBolt = sim.Game.System(
      'Game/TestSpawnIncomingBolt',
      {
        resources: { time: sim.Game.System.readResource(gameClock.Time) },
        commands: Command.allow(
          Command.spawns(Projectile, Renderable3D, transform3D.Transform, transform3D.PreviousTransform),
        ),
      },
      ({ resources, commands }) => {
        const time = resources.time.get();
        const tf = {
          position: { x: preHit.hero.x, y: 0.9, z: preHit.hero.z - 0.8 },
          rotation: QUAT_IDENTITY,
          scale: { x: 1, y: 1, z: 1 },
        };
        commands.spawn(
          sim.Game.Command.spawn(
            [
              Projectile,
              {
                owner: 'enemy',
                kind: 'void_bolt',
                dirX: 0,
                dirZ: 1,
                speed: 20,
                damage: 50,
                poiseDamage: 20,
                radius: 0.4,
                expiresAt: deadlineAfter(time, 2),
                pierce: false,
                hitIds: [],
              },
            ],
            [Renderable3D, { kind: 'projectile_enemy', variant: 0 }],
            [transform3D.Transform, tf],
            [transform3D.PreviousTransform, tf],
          ),
        );
      },
    );
    expect(sim.runtime.tick(sim.Game.Schedule(SpawnBolt, sim.Game.Schedule.applyDeferred())).ok).toBe(true);

    // Step 4 ticks so bolt impacts Hero mid-cleave.
    expect(stepFixedTicks(sim.runtime, sim.update, 4).ok).toBe(true);
    const postHit = Inspector.run(sim.runtime, sim.InspectViewState);

    // 50 raw damage * 0.6 hyper-armor multiplier = 30 damage, and Hero stays Attacking (NO Hitstun!).
    expect(hpBefore - postHit.hero.hp).toBe(Math.round(50 * GAME_TUNING.runes.iron_aegis.hyperArmorDamageMult));
    expect(postHit.hero.action).toBe('Attacking');
  });
});
