import {
  Clock,
  createNoopAudioService,
  Debug,
  Events,
  Gamepad,
  HostClock,
  Inspector,
  Keyboard,
  Ops,
  Pointer,
} from 'brought/core';
import { assertDeterministicRun, assertSnapshotRoundTrip, stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  buildPillarSpatialHash,
  clampToWalkableArena,
  CombatFeedbackEvent,
  createSimulation,
  GAME_TUNING,
  HostIntentEvent,
  keyBindings,
  makeControls,
  padBindings,
  pointerBindings,
  resolveArenaMovement,
  sweepSegmentAgainstArena,
  ZoneGate,
  type PillarObstacle,
} from '../src/sim/index.ts';

function makeSim(
  keyTimeline: Parameters<typeof Keyboard.scripted<typeof keyBindings>>[1] = [],
  padTimeline: Parameters<typeof Gamepad.scripted<typeof padBindings>>[1] = [],
) {
  const sim = createSimulation({
    initialFlow: 'Playing',
    controls: makeControls({
      keyboard: Keyboard.scripted(keyBindings, keyTimeline),
      pointer: Pointer.scripted(pointerBindings, []),
      gamepad: Gamepad.scripted(padBindings, padTimeline),
    }),
    audio: createNoopAudioService(),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  const init = sim.runtime.tick(sim.setup);
  expect(init.ok).toBe(true);
  return sim;
}

describe('Feature 1 — Arena geometry, SpatialHash3D, hero locomotion & Rift Dash', () => {
  it('enforces analytic zone containment and blocks closed ZoneGates while allowing open bridge traversal', () => {
    const arena = GAME_TUNING.arena;
    const r = GAME_TUNING.hero.radius;

    // Closed causeway gate stops hero at minZ + r (-13.45).
    const blocked = clampToWalkableArena(0, -16, r, arena, {
      causewayOpen: false,
      cloisterOpen: false,
    });
    expect(blocked.clamped).toBe(true);
    expect(blocked.z).toBeCloseTo(-14 + r, 5);

    // Open causeway gate allows seamless traversal down Bridge 0->1 and into Cloister.
    const onBridge = clampToWalkableArena(0, -18, r, arena, {
      causewayOpen: true,
      cloisterOpen: false,
    });
    expect(onBridge.clamped).toBe(false);
    expect(onBridge.z).toBeCloseTo(-18, 5);

    // Bridge railings clamp X within [-3.8 + r, 3.8 - r] when pushing sideways on bridge.
    const railing = clampToWalkableArena(4.5, -18, r, arena, {
      causewayOpen: true,
      cloisterOpen: false,
    });
    expect(railing.clamped).toBe(true);
    expect(railing.x).toBeCloseTo(3.8 - r, 5);
    expect(railing.z).toBeCloseTo(-18, 5);

    // Pushing North into Causeway's North wall outside the bridge opening clamps to wall Z (no snap).
    const northWall = clampToWalkableArena(8, -14.2, r, arena, {
      causewayOpen: true,
      cloisterOpen: false,
    });
    expect(northWall.clamped).toBe(true);
    expect(northWall.x).toBeCloseTo(8, 5);
    expect(northWall.z).toBeCloseTo(-14 + r, 5);

    // Closed cloister gate stops hero at -48 + r, while open allows entry into Sanctum.
    const cloisterBlocked = clampToWalkableArena(0, -52, r, arena, {
      causewayOpen: true,
      cloisterOpen: false,
    });
    expect(cloisterBlocked.clamped).toBe(true);
    expect(cloisterBlocked.z).toBeCloseTo(-48 + r, 5);

    const sanctumOpen = clampToWalkableArena(0, -70, r, arena, {
      causewayOpen: true,
      cloisterOpen: true,
    });
    expect(sanctumOpen.clamped).toBe(false);
    expect(sanctumOpen.z).toBeCloseTo(-70, 5);
  });

  it('slides smoothly around circular pillars indexed by SpatialHash3D and detects segment hits', () => {
    const arena = GAME_TUNING.arena;
    const pillars: PillarObstacle[] = arena.pillars.map((p, idx) => ({
      id: idx,
      x: p.x,
      z: p.z,
      radius: p.radius,
    }));
    const hash = buildPillarSpatialHash(pillars, 4);
    const p0 = pillars[0]!; // Causeway west pillar at (-4.8, -2.0), r=1.05
    const heroR = GAME_TUNING.hero.radius;

    // Attempt to step inside pillar center + offset; must push cleanly to exact radial separation.
    const slid = resolveArenaMovement(
      p0.x + 0.3,
      p0.z + 0.4,
      heroR,
      arena,
      { causewayOpen: false, cloisterOpen: false },
      pillars,
      hash,
    );
    expect(slid.hitPillar).toBe(true);
    const dist = Math.sqrt((slid.x - p0.x) * (slid.x - p0.x) + (slid.z - p0.z) * (slid.z - p0.z));
    expect(dist).toBeGreaterThanOrEqual(p0.radius + heroR - 1e-4);

    // Sweeping a ray directly through p0 stops before passing through the pillar.
    const sweep = sweepSegmentAgainstArena(
      p0.x,
      p0.z + 4,
      p0.x,
      p0.z - 4,
      0.3,
      arena,
      { causewayOpen: false, cloisterOpen: false },
      pillars,
      hash,
    );
    expect(sweep.hit).toBe(true);
    expect(sweep.z).toBeGreaterThan(p0.z);
  });

  it('blocks hero at closed Causeway gate in ECS and traverses bridge once ZoneGate opens', () => {
    // Run straight North from spawn (0, 7.5) for 240 ticks (4s).
    const sim = makeSim([{ frame: 1, press: ['move.up'] as const }]);
    expect(stepFixedTicks(sim.runtime, sim.update, 240).ok).toBe(true);

    const blockedView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(blockedView.hero.z).toBeCloseTo(-14 + GAME_TUNING.hero.radius, 3);
    expect(blockedView.currentZone).toBe('causeway');

    // Open Causeway gate via an ECS helper system and keep walking North into Cloister.
    const OpenCausewayGate = sim.Game.System(
      'Game/TestOpenCausewayGate',
      {
        queries: {
          gates: sim.Game.Query({ selection: { gate: sim.Game.Query.write(ZoneGate) } }),
        },
      },
      ({ queries }) => {
        for (const { count, gate } of queries.gates.each()) {
          for (let i = 0; i < count; i++) {
            const g = gate[i]!;
            if (g.zone === 'causeway') {
              gate[i] = { ...g, open: true };
            }
          }
        }
      },
    );
    expect(sim.runtime.tick(sim.Game.Schedule(OpenCausewayGate)).ok).toBe(true);

    const feedbackReader = Events.reader(sim.runtime, CombatFeedbackEvent);
    const zoneEvents: string[] = [];
    for (let step = 0; step < 120; step++) {
      expect(sim.runtime.tick(sim.update).ok).toBe(true);
      for (const { value } of feedbackReader.take()) {
        if (value._tag === 'ZoneEntered') {
          zoneEvents.push(value.zone);
        }
      }
    }

    const cloisterView = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(cloisterView.hero.z).toBeLessThan(-22);
    expect(cloisterView.currentZone).toBe('cloister');
    expect(zoneEvents).toContain('cloister');
  });

  it('supports responsive mouse SetAimPoint, gamepad right-stick, and keyboard facing parity', () => {
    // 1. Mouse SetAimPoint aims directly East (+X) from hero spawn (0, 7.5).
    const mouseSim = makeSim([]);
    Events.send(mouseSim.runtime, HostIntentEvent, { _tag: 'SetAimPoint', x: 8, z: 7.5 });
    expect(stepFixedTicks(mouseSim.runtime, mouseSim.update, 2).ok).toBe(true);
    const mouseView = Inspector.run(mouseSim.runtime, mouseSim.InspectViewState);
    expect(mouseView.hero.yaw).toBeCloseTo(Ops.atan2(1, 0), 3);

    // 2. Gamepad right stick overrides facing to South-West (-1, 1).
    const padSim = makeSim([], [{ frame: 1, right: { x: -1, y: 1 } }]);
    expect(stepFixedTicks(padSim.runtime, padSim.update, 3).ok).toBe(true);
    const padView = Inspector.run(padSim.runtime, padSim.InspectViewState);
    expect(padView.hero.yaw).toBeCloseTo(Ops.atan2(-1, 1), 3);

    // 3. Keyboard movement updates facing cleanly to West (-1, 0).
    const kbSim = makeSim([{ frame: 1, press: ['move.left'] as const }]);
    expect(stepFixedTicks(kbSim.runtime, kbSim.update, 5).ok).toBe(true);
    const kbView = Inspector.run(kbSim.runtime, kbSim.InspectViewState);
    expect(kbView.hero.yaw).toBeCloseTo(Ops.atan2(-1, 0), 3);
    expect(kbView.hero.x).toBeLessThan(0);
  });

  it('executes Rift Dash with charges, i-frames, action buffering, cooldown recharge, and determinism', () => {
    const timeline = [
      { frame: 1, press: ['move.right', 'dash'] as const },
      { frame: 2, release: ['dash'] as const },
      { frame: 10, press: ['dash'] as const }, // Buffered near end of first dash (0.2s = 12 ticks)
      { frame: 11, release: ['dash'] as const },
      { frame: 30, release: ['move.right'] as const },
    ];
    const sim = makeSim(timeline);
    const feedback = Events.reader(sim.runtime, CombatFeedbackEvent);

    let dashBurstCount = 0;
    const drainBursts = () => {
      for (const { value } of feedback.take()) {
        if (value._tag === 'DashBurst') dashBurstCount += 1;
      }
    };

    // Frame 1 triggers first dash.
    expect(stepFixedTicks(sim.runtime, sim.update, 2, { onTick: drainBursts }).ok).toBe(true);
    const midDash1 = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(midDash1.hero.action).toBe('Dashing');
    expect(midDash1.hero.dashCharges).toBe(GAME_TUNING.hero.dashMaxCharges - 1);
    expect(midDash1.hero.speed).toBeGreaterThan(GAME_TUNING.hero.moveSpeed * 2);

    // Advance through first dash end (~12 ticks) so buffered second dash fires automatically.
    expect(stepFixedTicks(sim.runtime, sim.update, 14, { onTick: drainBursts }).ok).toBe(true);
    const midDash2 = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(midDash2.hero.action).toBe('Dashing');
    expect(midDash2.hero.dashCharges).toBe(0);

    // Wait for both dash charges to recharge (2 * 0.75s = 90 ticks + dash duration).
    expect(stepFixedTicks(sim.runtime, sim.update, 110, { onTick: drainBursts }).ok).toBe(true);
    const recharged = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(recharged.hero.action).toBe('Idle');
    expect(recharged.hero.dashCharges).toBe(GAME_TUNING.hero.dashMaxCharges);

    expect(dashBurstCount).toBe(2);

    // Determinism & JSON snapshot round-trip during active dash.
    const sharedUpdate = makeSim([]).update;
    const det = assertDeterministicRun({
      createRuntime: () => makeSim(timeline).runtime,
      ticks: 60,
      step: (rt) => rt.tick(sharedUpdate),
    });
    expect(det.deterministic).toBe(true);

    const rtSim = makeSim(timeline);
    expect(stepFixedTicks(rtSim.runtime, rtSim.update, 4).ok).toBe(true);
    const rt = assertSnapshotRoundTrip(rtSim.runtime);
    expect(rt.checksumAfter).toBe(rt.checksumBefore);
    expect(Clock.elapsed(sim.clock.start())).toBe(0);
  });
});
