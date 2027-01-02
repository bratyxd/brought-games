import {
  createNoopAudioService,
  Debug,
  Gamepad,
  HostClock,
  Inspector,
  Keyboard,
  Pointer,
} from 'brought/core';
import {
  assertDeterministicRun,
  assertSnapshotRoundTrip,
  stepFixedTicks,
  verifyDeterminism,
} from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  createSimulation,
  keyBindings,
  makeControls,
  padBindings,
  pointerBindings,
} from '../src/sim/index.ts';

function makeHeadlessSim(
  keyTimeline: Parameters<typeof Keyboard.scripted<typeof keyBindings>>[1] = [],
  padTimeline: Parameters<typeof Gamepad.scripted<typeof padBindings>>[1] = [],
  initialFlow: 'Title' | 'Playing' = 'Playing',
) {
  const sim = createSimulation({
    initialFlow,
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

describe('riftblade shared contract & determinism', () => {
  it('transitions from Title to Playing via confirm press and moves hero deterministically', () => {
    const timeline = [
      { frame: 1, press: ['confirm'] as const },
      { frame: 2, release: ['confirm'] as const },
      { frame: 5, press: ['move.right', 'dash'] as const },
      { frame: 20, release: ['move.right', 'dash'] as const },
    ];
    const sharedUpdate = makeHeadlessSim([], [], 'Title').update;

    const report = assertDeterministicRun({
      createRuntime: () => makeHeadlessSim(timeline, [], 'Title').runtime,
      ticks: 60,
      step: (runtime) => runtime.tick(sharedUpdate),
    });
    expect(report.deterministic).toBe(true);

    const sim = makeHeadlessSim(timeline, [], 'Title');
    expect(Inspector.run(sim.runtime, sim.InspectViewState).flow).toBe('Title');
    const stepped = stepFixedTicks(sim.runtime, sim.update, 60);
    expect(stepped).toEqual({ ok: true, ticksExecuted: 60 });

    const view = Inspector.run(sim.runtime, sim.InspectViewState);
    expect(view.flow).toBe('Playing');
    expect(view.hero.x).toBeGreaterThan(0);
    expect(view.blade.state).toBe('Stowed');
    expect(view.shrines.length).toBe(2);

    // Gamepad left stick moves hero identically in headless mode.
    const padSim = makeHeadlessSim(
      [],
      [
        { frame: 2, left: { x: 1, y: 0 }, press: ['south'] },
        { frame: 20, left: { x: 0, y: 0 }, release: ['south'] },
      ],
      'Playing',
    );
    expect(stepFixedTicks(padSim.runtime, padSim.update, 30).ok).toBe(true);
    expect(Inspector.run(padSim.runtime, padSim.InspectViewState).hero.x).toBeGreaterThan(0);
  });

  it('round-trips full world snapshot cleanly through JSON', () => {
    const sim = makeHeadlessSim([], [], 'Playing');
    expect(stepFixedTicks(sim.runtime, sim.update, 45).ok).toBe(true);

    const roundTrip = assertSnapshotRoundTrip(sim.runtime);
    expect(roundTrip.checksumAfter).toBe(roundTrip.checksumBefore);

    const check = verifyDeterminism({
      createRuntime: () => makeHeadlessSim([], [], 'Playing').runtime,
      ticks: 30,
      step: (runtime) => runtime.tick(sim.update),
    });
    expect(check.deterministic).toBe(true);
  });
});
