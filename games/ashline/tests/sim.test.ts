import { Debug, Events, HostClock, Inspector, createNoopAudioService } from 'brought/core';
import { assertDeterministicRun, assertSnapshotRoundTrip, stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  FeedbackEvent,
  InspectViewState,
  UiIntent,
  makeScriptedControls,
  makeSimulation,
  setup,
  update,
} from '../src/sim/index.ts';

function createTestRuntime(seed = 0x12345678) {
  const audio = createNoopAudioService();
  const runtime = makeSimulation({
    seed,
    audio,
    controls: makeScriptedControls(),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  const init = runtime.tick(setup);
  expect(init.ok).toBe(true);
  return { runtime, audio };
}

describe('Ashline ECS flow, determinism, and snapshot round-trip', () => {
  it('transitions Title -> RouteMap -> Running -> Paused -> Running and spawns 4 crew', () => {
    const { runtime, audio } = createTestRuntime();
    const feedback = Events.reader(runtime, FeedbackEvent);

    let view = Inspector.run(runtime, InspectViewState);
    expect(view.flow).toBe('Title');
    expect(view.campaign.currentTownId).toBe('cinderpost');
    expect(view.frontier.towns.length).toBe(5);
    expect(view.frontier.outgoingLegs.length).toBeGreaterThanOrEqual(2);

    Events.send(runtime, UiIntent, { kind: 'new_run' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow).toBe('RouteMap');
    expect(view.step).toBe(0); // clock held outside Running

    Events.send(runtime, UiIntent, { kind: 'select_leg', legId: 'cinder_to_slagworks' });
    Events.send(runtime, UiIntent, { kind: 'depart_leg' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow).toBe('Running');
    expect(view.train.activeLegId).toBe('cinder_to_slagworks');
    expect(view.crew.length).toBe(4);
    expect(view.crew.map((c) => c.role)).toEqual(['conductor', 'stoker', 'gunner', 'fixer']);
    expect(view.crew.filter((c) => c.isPlayer).length).toBe(1);

    const emitted = feedback.take().map((e) => e.value.kind);
    expect(emitted).toContain('whistle');
    expect(emitted).toContain('autosave_ready');

    // Depart tick commits Running before AdvanceTime, advancing step to 1; +30 ticks -> 31
    expect(view.step).toBe(1);
    expect(stepFixedTicks(runtime, update, 30).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.step).toBe(31);

    // Pause holds the clock cleanly
    Events.send(runtime, UiIntent, { kind: 'toggle_pause' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    const stepAtPause = Inspector.run(runtime, InspectViewState).step;
    expect(Inspector.run(runtime, InspectViewState).flow).toBe('Paused');

    expect(stepFixedTicks(runtime, update, 20).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).step).toBe(stepAtPause);

    // Resume resumes the clock
    Events.send(runtime, UiIntent, { kind: 'toggle_pause' });
    expect(stepFixedTicks(runtime, update, 10).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).flow).toBe('Running');
    expect(Inspector.run(runtime, InspectViewState).step).toBe(stepAtPause + 10);

    // Mute toggles audio service cleanly
    expect(audio.isMuted('master')).toBe(false);
    Events.send(runtime, UiIntent, { kind: 'toggle_mute' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    expect(audio.isMuted('master')).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).settings.muted).toBe(true);
  });

  it('produces bit-identical checksums across independent runs and round-trips JSON snapshots', () => {
    const report = assertDeterministicRun({
      createRuntime: () => {
        const runtime = makeSimulation({
          seed: 0x0a5411e,
          audio: createNoopAudioService(),
          controls: makeScriptedControls([
            { frame: 2, press: ['confirm'] },
            { frame: 3, release: ['confirm'] },
            { frame: 5, press: ['confirm'] },
            { frame: 6, release: ['confirm'] },
            { frame: 40, press: ['pause'] },
            { frame: 41, release: ['pause'] },
            { frame: 55, press: ['pause'] },
            { frame: 56, release: ['pause'] },
          ]),
          debug: Debug.enable({ hostClock: HostClock.test() }),
        });
        const init = runtime.tick(setup);
        expect(init.ok).toBe(true);
        return runtime;
      },
      ticks: 120,
      step: (runtime) => runtime.tick(update),
      checkEveryTick: true,
      verifySnapshotRoundTrip: true,
    });

    expect(report.deterministic).toBe(true);
    expect(report.ticksExecuted).toBe(120);

    // Also test explicit JSON snapshot round-trip while mid-leg
    const { runtime } = createTestRuntime(0x9999);
    Events.send(runtime, UiIntent, { kind: 'new_run' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    Events.send(runtime, UiIntent, { kind: 'depart_leg' });
    expect(stepFixedTicks(runtime, update, 20).ok).toBe(true);

    const roundTrip = assertSnapshotRoundTrip(runtime);
    expect(roundTrip.checksumAfter).toBe(roundTrip.checksumBefore);
  });

  it('supports Gamepad A/South (primary) to confirm menus and depart route legs', () => {
    const runtime = makeSimulation({
      seed: 0x50074,
      audio: createNoopAudioService(),
      controls: makeScriptedControls(
        [],
        [
          { frame: 2, press: ['south'] },
          { frame: 3, release: ['south'] },
          { frame: 5, press: ['south'] },
          { frame: 6, release: ['south'] },
        ],
      ),
      debug: Debug.enable({ hostClock: HostClock.test() }),
    });
    expect(runtime.tick(setup).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).flow).toBe('Title');

    // Frame 2 press transitions Title -> RouteMap
    expect(stepFixedTicks(runtime, update, 3).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).flow).toBe('RouteMap');

    // Frame 5 press transitions RouteMap -> Running
    expect(stepFixedTicks(runtime, update, 3).ok).toBe(true);
    const view = Inspector.run(runtime, InspectViewState);
    expect(view.flow).toBe('Running');
    expect(view.crew.length).toBe(4);
  });
});
