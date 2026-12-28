import { Debug, Events, HostClock, Inspector, Snapshot } from 'brought/core';
import { assertSnapshotRoundTrip, stepFixedTicks, verifyDeterminism } from 'brought/testing';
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

function bootSim(
  keyboardTimeline: Parameters<typeof makeScriptedControls>[0] = [],
  seed?: number,
) {
  const runtime = makeSimulation({
    controls: makeScriptedControls(keyboardTimeline),
    seed,
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  const init = runtime.tick(setup);
  expect(init.ok).toBe(true);
  return runtime;
}

describe('Emberkeep core ECS flow, controls, movement, dash, and determinism', () => {
  it('transitions Title -> Playing -> Paused -> Playing -> Restart and holds Clock while paused', () => {
    const runtime = bootSim();
    const feedbackReader = Events.reader(runtime, FeedbackEvent);

    // Starts in Title with Clock held at 0
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.flow.tag).toBe('Title');
    expect(view.zoneId).toBe('village');
    expect(view.ticks).toBe(0);

    const holdTicks = stepFixedTicks(runtime, update, 10);
    expect(holdTicks.ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow.tag).toBe('Title');
    expect(view.ticks).toBe(0);

    // Start game via UiIntent
    Events.send(runtime, UiIntent, { _tag: 'startGame' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow.tag).toBe('Playing');
    expect(view.ticks).toBe(1);

    // Advance 20 ticks in Playing
    expect(stepFixedTicks(runtime, update, 20).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.ticks).toBe(21);

    // Pause holds clock
    Events.send(runtime, UiIntent, { _tag: 'togglePause' });
    expect(stepFixedTicks(runtime, update, 15).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow.tag).toBe('Paused');
    expect(view.ticks).toBe(21);

    // Resume resumes clock
    Events.send(runtime, UiIntent, { _tag: 'togglePause' });
    expect(stepFixedTicks(runtime, update, 5).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow.tag).toBe('Playing');
    expect(view.ticks).toBe(26);

    // Pause -> Restart resets player cleanly into Playing
    Events.send(runtime, UiIntent, { _tag: 'togglePause' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    Events.send(runtime, UiIntent, { _tag: 'restart' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow.tag).toBe('Playing');
    expect(view.zoneId).toBe('village');
    expect(view.player.hp).toBe(view.player.maxHp);

    // Verify UI click feedback emitted
    const events = feedbackReader.take().map((e) => e.value._tag);
    expect(events).toContain('ui_click');
  });

  it('supports 8-way wall-sliding movement that stops cleanly on solid walls and emits M/V setting events', () => {
    // Frame 0: press confirm to start; Frame 1..60: hold move.up and move.left + toggle M & V
    const runtime = bootSim([
      { frame: 0, press: ['confirm'] },
      { frame: 1, press: ['move.right'] },
      { frame: 20, release: ['move.right'], press: ['move.up', 'mute', 'reducedMotion'] },
      { frame: 21, release: ['mute', 'reducedMotion'] },
      { frame: 180, release: ['move.up'] },
    ]);
    const feedbackReader = Events.reader(runtime, FeedbackEvent);

    const startView = Inspector.run(runtime, InspectViewState);
    const startX = startView.player.x;
    const startY = startView.player.y;

    expect(stepFixedTicks(runtime, update, 20).ok).toBe(true);
    const afterRight = Inspector.run(runtime, InspectViewState);
    expect(afterRight.player.x).toBeGreaterThan(startX + 10);
    expect(afterRight.player.y).toBeCloseTo(startY, 2);

    // Walk up continuously toward the northern locked Crypt Gate wall (row 0, y <= 16)
    expect(stepFixedTicks(runtime, update, 170).ok).toBe(true);
    const afterNorth = Inspector.run(runtime, InspectViewState);
    expect(afterNorth.player.y).toBeGreaterThanOrEqual(21.5); // 16 wall edge + 6 radius - skin
    expect(afterNorth.player.y).toBeLessThan(35);

    const settingEvents = feedbackReader
      .take()
      .map((e) => e.value)
      .filter((e) => e._tag === 'setting_toggled');
    expect(settingEvents.map((e) => e.setting)).toEqual(['mute', 'reduced_motion']);
  });

  it('executes Quick Dash speed burst, invulnerability window, and cooldown enforcement', () => {
    const runtime = bootSim([
      { frame: 0, press: ['confirm'] },
      { frame: 1, press: ['move.right', 'dash'] },
      { frame: 2, release: ['dash'] },
      // Attempt second dash immediately after first ends (during cooldown)
      { frame: 15, press: ['dash'] },
      { frame: 16, release: ['dash'] },
      // Attempt dash again after cooldown finishes (> 0.18 + 0.75 = 0.93s = ~56 ticks)
      { frame: 65, press: ['dash'] },
      { frame: 66, release: ['dash', 'move.right'] },
    ]);
    const feedbackReader = Events.reader(runtime, FeedbackEvent);

    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    const beforeDash = Inspector.run(runtime, InspectViewState);

    // Step 2 ticks into dash
    expect(stepFixedTicks(runtime, update, 2).ok).toBe(true);
    const midDash = Inspector.run(runtime, InspectViewState);
    expect(midDash.player.combatTag).toBe('dashing');
    expect(midDash.player.isInvuln).toBe(true);
    expect(midDash.player.x - beforeDash.player.x).toBeGreaterThan(5);

    // Step to tick 25 (second dash at frame 15 should be ignored due to cooldown)
    expect(stepFixedTicks(runtime, update, 25).ok).toBe(true);
    const dashCountDuringCd = feedbackReader
      .take()
      .filter((e) => e.value._tag === 'player_dash').length;
    expect(dashCountDuringCd).toBe(1);

    // Step past tick 70 (third dash at frame 65 should fire!)
    expect(stepFixedTicks(runtime, update, 50).ok).toBe(true);
    const dashCountAfterCd = feedbackReader
      .take()
      .filter((e) => e.value._tag === 'player_dash').length;
    expect(dashCountAfterCd).toBe(1);
  });

  it('maintains bit-identical determinism and clean JSON snapshot round-trip', () => {
    const timeline: Parameters<typeof makeScriptedControls>[0] = [
      { frame: 0, press: ['confirm'] },
      { frame: 2, press: ['move.right', 'move.down'] },
      { frame: 10, press: ['dash'] },
      { frame: 11, release: ['dash'] },
      { frame: 30, release: ['move.down'], press: ['attack'] },
      { frame: 31, release: ['attack'] },
      { frame: 50, release: ['move.right'], press: ['shield'] },
      { frame: 70, release: ['shield'] },
    ];

    const report = verifyDeterminism({
      createRuntime: () => bootSim(timeline, 0x123456),
      ticks: 90,
      step: (rt) => rt.tick(update),
      checkEveryTick: true,
      verifySnapshotRoundTrip: true,
    });
    expect(report.deterministic).toBe(true);
    expect(report.divergedAtTick).toBeNull();
    expect(report.checksumA).toBe(report.checksumB);

    // Verify independent restore + continued ticking stays bit-identical
    const original = bootSim(timeline, 0x123456);
    expect(stepFixedTicks(original, update, 45).ok).toBe(true);
    const roundTrip = assertSnapshotRoundTrip(original);
    expect(roundTrip.checksumBefore).toBe(roundTrip.checksumAfter);

    const restored = makeSimulation({
      controls: makeScriptedControls([], []),
      seed: 0x123456,
    });
    const res = Snapshot.restore(restored, JSON.parse(roundTrip.json) as unknown);
    expect(res.ok).toBe(true);
    const hashA = Snapshot.checksum(original);
    const hashB = Snapshot.checksum(restored);
    expect(hashA.ok && hashB.ok).toBe(true);
    if (hashA.ok && hashB.ok) {
      expect(hashA.value).toBe(hashB.value);
    }
  });
});
