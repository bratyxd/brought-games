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
import { assertDeterministicRun, assertSnapshotRoundTrip, stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  ColliderCylinder,
  CombatFeedbackEvent,
  createSimulation,
  Enemy,
  EnemyState,
  GAME_TUNING,
  Health,
  HeroTag,
  HostIntentEvent,
  keyBindings,
  makeControls,
  padBindings,
  PlayerProgression,
  pointerBindings,
  Poise,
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

function spawnEnemy(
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
    'Game/TestSpawnRiftEnemy',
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

function configureHero(
  sim: ReturnType<typeof makeSim>,
  opts: { readonly hp?: number; readonly aether?: number; readonly runes?: readonly RuneId[] },
) {
  const Config = sim.Game.System(
    'Game/TestConfigureHeroRift',
    {
      queries: {
        heroes: sim.Game.Query({
          selection: {
            hero: sim.Game.Query.write(HeroTag),
            health: sim.Game.Query.write(Health),
            prog: sim.Game.Query.write(PlayerProgression),
          },
        }),
      },
    },
    ({ queries }) => {
      for (const { count, hero, health, prog } of queries.heroes.each()) {
        for (let i = 0; i < count; i++) {
          if (opts.hp !== undefined) {
            health[i] = { hp: opts.hp, maxHp: health[i]!.maxHp };
          }
          if (opts.aether !== undefined) {
            hero[i] = { ...hero[i]!, aether: opts.aether };
          }
          if (opts.runes !== undefined) {
            prog[i] = { ...prog[i]!, runes: [...opts.runes] };
          }
        }
      }
    },
  );
  expect(sim.runtime.tick(sim.Game.Schedule(Config)).ok).toBe(true);
}

describe('Feature 3 — Signature Spectral Riftblade (Throw, Tether, Recall-Rip, Warp-Strike)', () => {
  it('throws piercing blade applying RiftTetherMark, plants at max range, and executes Recall-Rip rupture with pull, Aether, Siphon Tether heal, and Twin Echo detonation', () => {
    // Throw North at frame 1, wait until planted (~27 ticks at 26 m/s for 11.5m), then Recall-Rip at frame 35.
    const timeline = [
      { frame: 1, press: ['riftThrow'] as const },
      { frame: 2, release: ['riftThrow'] as const },
      { frame: 35, press: ['riftThrow'] as const },
      { frame: 36, release: ['riftThrow'] as const },
    ];
    const sim = makeSim(timeline);
    configureHero(sim, { hp: 60, aether: 50, runes: ['siphon_tether', 'twin_echo'] });

    // Place two enemies along North throw corridor (hero spawns at (0, 7.5), blade plants around z = -4.7).
    // Caster stays at preferred range (~-1..-4) right next to the planted anchor so Twin Echo detonates cleanly on it!
    spawnEnemy(sim, 0, 2.5, 'sentinel', 400); // Sentinel facing South (+Z) towards Hero — rupture bypasses shield!
    spawnEnemy(sim, 0, -4.5, 'caster', 400); // Caster maintains range near anchor -> Twin Echo detonates on it!

    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);
    let planted = false;
    let ruptureEvents = 0;
    let ruptureCritHits = 0;
    const drain = () => {
      for (const { value } of feedback.take()) {
        if (value._tag === 'RiftPlant') planted = true;
        if (value._tag === 'RiftRupture') ruptureEvents += 1;
        if (value._tag === 'DamageDealt' && value.isRupture && value.isCrit && !value.isShieldBlocked) {
          ruptureCritHits += 1;
        }
      }
    };

    // Step 5 ticks -> blade is Flying.
    expect(stepFixedTicks(sim.runtime, sim.update, 5, { onTick: drain }).ok).toBe(true);
    expect(Inspector.run(sim.runtime, sim.InspectViewState).blade.state).toBe('Flying');

    // Step to frame 32 -> blade is Planted and both enemies are tethered.
    expect(stepFixedTicks(sim.runtime, sim.update, 27, { onTick: drain }).ok).toBe(true);
    const plantedView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(planted).toBe(true);
    expect(plantedView.blade.state).toBe('Planted');
    expect(plantedView.blade.tetheredCount).toBe(2);
    expect(plantedView.enemies.every((e) => e.tethered)).toBe(true);
    const sentinelZBeforeRip = plantedView.enemies.find((e) => e.archetype === 'sentinel')!.z;
    const casterHpBeforeRip = plantedView.enemies.find((e) => e.archetype === 'caster')!.hp;
    const hpBeforeRip = plantedView.hero.hp;

    // Step through Recall-Rip (frame 35..57) -> blade arrives (22 ticks at 34m/s), ruptures both tethered enemies, pulls Sentinel toward hero, heals via siphon_tether.
    expect(stepFixedTicks(sim.runtime, sim.update, 25, { onTick: drain }).ok).toBe(true);
    const afterRipView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(afterRipView.blade.state).toBe('Stowed');
    expect(afterRipView.stats.riftRuptures).toBe(2);
    expect(ruptureCritHits).toBe(2);
    expect(afterRipView.hero.hp).toBeGreaterThan(hpBeforeRip);
    expect(afterRipView.enemies.find((e) => e.archetype === 'sentinel')!.z).toBeGreaterThan(
      sentinelZBeforeRip,
    );
    const casterHpAfterRip = afterRipView.enemies.find((e) => e.archetype === 'caster')!.hp;
    expect(casterHpAfterRip).toBeLessThan(casterHpBeforeRip);

    // Advance another 30 ticks (~0.5s) -> Twin Echo detonates at anchor (-4.7) damaging nearby caster!
    expect(stepFixedTicks(sim.runtime, sim.update, 30, { onTick: drain }).ok).toBe(true);
    const afterEchoView = Inspector.run(sim.runtime, sim.InspectViewState);
    const casterHpAfterEcho = afterEchoView.enemies.find((e) => e.archetype === 'caster')!.hp;
    expect(casterHpAfterEcho).toBeLessThan(casterHpAfterRip);
    expect(ruptureEvents).toBeGreaterThanOrEqual(2);

    // Snapshot round-trip while blade is planted + determinism across full sequence.
    const rtSim = makeSim(timeline);
    spawnEnemy(rtSim, 0, 2.5, 'sentinel', 400);
    expect(stepFixedTicks(rtSim.runtime, rtSim.update, 32).ok).toBe(true);
    const rt = assertSnapshotRoundTrip(rtSim.runtime);
    expect(rt.checksumAfter).toBe(rt.checksumBefore);

    const sharedUpdate = makeSim([]).update;
    const det = assertDeterministicRun({
      createRuntime: () => {
        const s = makeSim(timeline);
        configureHero(s, { hp: 60, aether: 50, runes: ['siphon_tether', 'twin_echo'] });
        spawnEnemy(s, 0, 2.5, 'sentinel', 400);
        spawnEnemy(s, 0, -4.5, 'caster', 400);
        return s.runtime;
      },
      ticks: 90,
      step: (r) => r.tick(sharedUpdate),
    });
    expect(det.deterministic).toBe(true);
  });

  it('plants cleanly upon hitting a sandstone pillar before reaching max range', () => {
    // Causeway West pillar is at (-4.8, -2.0), radius 1.05. Aim directly at it from (0, 7.5).
    const timeline = [
      { frame: 2, press: ['riftThrow'] as const },
      { frame: 3, release: ['riftThrow'] as const },
    ];
    const sim = makeSim(timeline);
    Events.send(sim.runtime, HostIntentEvent, { _tag: 'SetAimPoint', x: -4.8, z: -2.0 });

    expect(stepFixedTicks(sim.runtime, sim.update, 40).ok).toBe(true);
    const view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.blade.state).toBe('Planted');
    // Distance from spawn (0, 7.5) to pillar front face (~9.3m) is strictly less than maxRange (11.5m).
    const dist = Math.sqrt(view.blade.x * view.blade.x + (view.blade.z - 7.5) * (view.blade.z - 7.5));
    expect(dist).toBeLessThan(GAME_TUNING.riftblade.maxRange - 0.5);
  });

  it('executes Warp-Strike blink to planted blade with Shatterstep Rift Nova instantly breaking Poise', () => {
    const timeline = [
      { frame: 1, press: ['riftThrow'] as const },
      { frame: 2, release: ['riftThrow'] as const },
      { frame: 34, press: ['warpStrike'] as const },
      { frame: 35, release: ['warpStrike'] as const },
    ];
    const sim = makeSim(timeline);
    configureHero(sim, { runes: ['shatterstep'] });

    // Place a Stalker (45 Poise) and Sentinel (95 Poise) near max-range plant point (~(0, -3.3)).
    spawnEnemy(sim, 3.8, -3.3, 'stalker', 300); // Outside base nova 3.6, INSIDE shatterstep nova 5.22!
    spawnEnemy(sim, 1.0, -3.3, 'sentinel', 400);

    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);
    let novaRadiusSeen = 0;
    let poiseBreakCount = 0;
    const drain = () => {
      for (const { value } of feedback.take()) {
        if (value._tag === 'WarpStrikeNova') novaRadiusSeen = value.radius;
        if (value._tag === 'PoiseBreak') poiseBreakCount += 1;
      }
    };

    // Wait for throw to plant, then Warp-Strike blink (~8 ticks) and land.
    expect(stepFixedTicks(sim.runtime, sim.update, 36, { onTick: drain }).ok).toBe(true);
    expect(Inspector.run(sim.runtime, sim.InspectViewState).hero.action).toBe('WarpStriking');

    expect(stepFixedTicks(sim.runtime, sim.update, 14, { onTick: drain }).ok).toBe(true);
    const landedView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(landedView.hero.action).toBe('Idle');
    expect(landedView.blade.state).toBe('Stowed');
    expect(landedView.hero.z).toBeLessThan(0); // Blinked all the way across the courtyard!
    expect(novaRadiusSeen).toBeCloseTo(
      GAME_TUNING.riftblade.warpNovaRadius * GAME_TUNING.runes.shatterstep.novaRadiusMult,
      3,
    );
    // Shatterstep nova deals 54 * 1.6 = 86 poise -> instantly staggers Stalker (45 Poise)!
    expect(poiseBreakCount).toBeGreaterThanOrEqual(1);
    expect(landedView.enemies.find((e) => e.archetype === 'stalker')!.staggered).toBe(true);
  });

  it('performs stowed Warp-Strike forward lunge fallback damaging enemy ahead when blade is Stowed', () => {
    const timeline = [
      { frame: 1, press: ['warpStrike'] as const },
      { frame: 2, release: ['warpStrike'] as const },
    ];
    const sim = makeSim(timeline);
    spawnEnemy(sim, 0, 3.0, 'stalker', 200);

    const startZ = Inspector.run(sim.runtime, sim.InspectViewState).hero.z;
    expect(stepFixedTicks(sim.runtime, sim.update, 20).ok).toBe(true);
    const endView = Inspector.run(sim.runtime, sim.InspectViewState);

    expect(endView.blade.state).toBe('Stowed');
    expect(endView.hero.z).toBeLessThan(startZ - 3.0);
    expect(endView.enemies[0]!.hp).toBeLessThan(200);
  });
});
