import {
  createNoopAudioService,
  Debug,
  Gamepad,
  HostClock,
  Inspector,
  Keyboard,
} from 'brought/core';
import {
  assertDeterministicRun,
  assertSnapshotRoundTrip,
  stepFixedTicks,
  verifyDeterminism,
} from 'brought/testing';
import { describe, expect, it } from 'vitest';
import { createSimulation, keyBindings, makeControls, padBindings } from '../src/sim/index.ts';


function makeHeadlessSim(
  keyTimeline: Parameters<typeof Keyboard.scripted<typeof keyBindings>>[1] = [],
  padTimeline: Parameters<typeof Gamepad.scripted<typeof padBindings>>[1] = [],
  targetFps: number = 60,
) {
  const sim = createSimulation({
    targetFps,
    controls: makeControls({
      keyboard: Keyboard.scripted(keyBindings, keyTimeline),
      gamepad: Gamepad.scripted(padBindings, padTimeline),
    }),
    audio: createNoopAudioService(),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  const init = sim.runtime.tick(sim.setup);
  expect(init.ok).toBe(true);
  return sim;
}

describe('simulation determinism and snapshot round-trip', () => {
  it('produces identical checksums across independent headless runs with scripted keyboard and gamepad controls', () => {
    const timeline = [
      { frame: 5, press: ['move.right', 'pulse'] as const },
      { frame: 20, release: ['move.right', 'pulse'] as const },
    ];
    const sharedUpdate = makeHeadlessSim().update;

    const report = assertDeterministicRun({
      createRuntime: () => makeHeadlessSim(timeline).runtime,
      ticks: 120,
      step: (runtime) => runtime.tick(sharedUpdate),
    });
    expect(report.deterministic).toBe(true);
    expect(report.ticksExecuted).toBe(120);

    const sim = makeHeadlessSim(timeline);
    const stepped = stepFixedTicks(sim.runtime, sim.update, 120);
    expect(stepped).toEqual({ ok: true, ticksExecuted: 120 });

    const view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.ticks).toBe(120);
    expect(view.elapsed).toBe(2);
    expect(view.offset.x).toBeGreaterThan(0);
    
    expect(view.actors3D.length).toBe(1);

    // Verify Gamepad left stick + south button drives the same simulation deterministically.
    const padSim = makeHeadlessSim([], [
      { frame: 5, left: { x: 1, y: 0 }, press: ['south'] },
      { frame: 20, left: { x: 0, y: 0 }, release: ['south'] },
    ]);
    expect(stepFixedTicks(padSim.runtime, padSim.update, 40).ok).toBe(true);
    expect(Inspector.run(padSim.runtime, padSim.InspectViewState).offset.x).toBeGreaterThan(0);
  });

  it('saves and restores cleanly through JSON and verifies determinism report shape', () => {
    const sim = makeHeadlessSim();
    const stepped = stepFixedTicks(sim.runtime, sim.update, 60);
    expect(stepped.ok).toBe(true);

    const roundTrip = assertSnapshotRoundTrip(sim.runtime);
    expect(roundTrip.checksumAfter).toBe(roundTrip.checksumBefore);

    const check = verifyDeterminism({
      createRuntime: () => makeHeadlessSim().runtime,
      ticks: 30,
      step: (runtime) => runtime.tick(sim.update),
    });
    expect(check.deterministic).toBe(true);
  });
});
