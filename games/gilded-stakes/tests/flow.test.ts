import { Debug, Events, HostClock, Inspector } from '@typeonce/ritmo';
import { Keyboard } from '@typeonce/ritmo-browser';
import { createNoopAudioService } from 'brought/core';
import {
  assertDeterministicRun,
  assertSnapshotRoundTrip,
  stepFixedTicks,
} from 'brought/testing';
import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import {
  FlowIntent,
  InspectViewState,
  KEY_BINDINGS,
  lockedTierFor,
  makeSimulation,
  setup,
  SfxEvent,
  TurnEvent,
  tuningSchema,
  UiToggleEvent,
  update,
} from '../src/sim/index.ts';

function bootSimulation(seed?: number, timeline: Keyboard.Timeline<typeof KEY_BINDINGS> = []) {
  const keyboard = Keyboard.scripted(KEY_BINDINGS, timeline);
  const runtime = makeSimulation({
    tuning: tuningJson,
    seed,
    keyboard,
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  const init = runtime.tick(setup);
  expect(init.ok).toBe(true);
  return runtime;
}

describe('Feature 1 — tuning, schemas, state machines, and match flow', () => {
  it('validates tuning.json strictly and rejects invalid milestones', () => {
    const parsed = tuningSchema.safeParse(tuningJson);
    expect(parsed.success).toBe(true);

    expect(lockedTierFor(0, tuningJson.milestones)).toBe(0);
    expect(lockedTierFor(14, tuningJson.milestones)).toBe(0);
    expect(lockedTierFor(15, tuningJson.milestones)).toBe(15);
    expect(lockedTierFor(29, tuningJson.milestones)).toBe(15);
    expect(lockedTierFor(30, tuningJson.milestones)).toBe(30);
    expect(lockedTierFor(45, tuningJson.milestones)).toBe(30);

    const invalidOrder = tuningSchema.safeParse({
      ...tuningJson,
      milestones: [30, 15],
    });
    expect(invalidOrder.success).toBe(false);

    const invalidOverflow = tuningSchema.safeParse({
      ...tuningJson,
      milestones: [15, 45],
    });
    expect(invalidOverflow.success).toBe(false);
  });

  it('spawns two tabletop dice actors hidden on Title and holds clock until Playing', () => {
    const runtime = bootSimulation();
    const initial = Inspector.run(runtime, InspectViewState);
    expect(initial.flow._tag).toBe('Title');
    expect(initial.turnPhase._tag).toBe('ReadyToRoll');
    expect(initial.dice).toHaveLength(2);
    expect(initial.dice[0]!.slot).toBe(0);
    expect(initial.dice[1]!.slot).toBe(1);
    expect(initial.dice[0]!.visual.visible).toBe(false);
    expect(initial.dice[1]!.visual.visible).toBe(false);
    expect(initial.dice[0]!.x).toBe(-tuningJson.board.dieSpacingX * 0.5);
    expect(initial.dice[1]!.x).toBe(tuningJson.board.dieSpacingX * 0.5);

    const stepped = stepFixedTicks(runtime, update, 30);
    expect(stepped.ok).toBe(true);

    const stillTitle = Inspector.run(runtime, InspectViewState);
    expect(stillTitle.flow._tag).toBe('Title');
    expect(stillTitle.step).toBe(0);
    expect(stillTitle.elapsed).toBe(0);
  });

  it('transitions Title -> Playing -> Paused -> Playing -> Restart via FlowIntent and holds clock on Pause', () => {
    const runtime = bootSimulation();
    const audio = createNoopAudioService();
    const turnEvents = Events.reader(runtime, TurnEvent);
    const sfxEvents = Events.reader(runtime, SfxEvent);

    // Start game via host FlowIntent
    Events.send(runtime, FlowIntent, { _tag: 'StartGame' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);

    const started = Inspector.run(runtime, InspectViewState);
    expect(started.flow._tag).toBe('Playing');
    expect(started.match.matchIndex).toBe(1);
    expect(started.match.player.luckyCoins).toBe(tuningJson.startingLuckyCoins);
    expect(started.match.ai.luckyCoins).toBe(tuningJson.startingLuckyCoins);
    expect(turnEvents.take().map((e) => e.value._tag)).toEqual(['MatchStarted']);

    for (const { value } of sfxEvents.take()) {
      audio.play(value.cue);
    }

    // Advance 60 ticks (1.0s) in Playing
    expect(stepFixedTicks(runtime, update, 60).ok).toBe(true);
    const afterPlay = Inspector.run(runtime, InspectViewState);
    expect(afterPlay.step).toBe(60);
    expect(afterPlay.elapsed).toBe(1);

    // Pause and run 45 ticks — clock must hold strictly at step 60
    Events.send(runtime, FlowIntent, { _tag: 'TogglePause' });
    expect(stepFixedTicks(runtime, update, 45).ok).toBe(true);
    const paused = Inspector.run(runtime, InspectViewState);
    expect(paused.flow._tag).toBe('Paused');
    expect(paused.step).toBe(61); // 1 tick advanced before HandleMatchFlow committed Paused

    const pausedStep = paused.step;
    expect(stepFixedTicks(runtime, update, 30).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).step).toBe(pausedStep);

    // Resume from Pause
    Events.send(runtime, FlowIntent, { _tag: 'TogglePause' });
    expect(stepFixedTicks(runtime, update, 10).ok).toBe(true);
    const resumed = Inspector.run(runtime, InspectViewState);
    expect(resumed.flow._tag).toBe('Playing');
    expect(resumed.step).toBe(pausedStep + 9);

    // Restart from Playing increments matchIndex and resets turn state
    Events.send(runtime, FlowIntent, { _tag: 'RestartGame' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    const restarted = Inspector.run(runtime, InspectViewState);
    expect(restarted.flow._tag).toBe('Playing');
    expect(restarted.turnPhase._tag).toBe('ReadyToRoll');
    expect(restarted.match.matchIndex).toBe(2);
    expect(restarted.turn.turnNumber).toBe(1);
    expect(turnEvents.take().map((e) => e.value._tag)).toEqual(['MatchStarted']);

    turnEvents.close();
    sfxEvents.close();
  });

  it('drives flow and UI toggle events via Keyboard.scripted', () => {
    const timeline: Keyboard.Timeline<typeof KEY_BINDINGS> = [
      { frame: 0, press: ['primary'], release: ['primary'] },
      { frame: 2, press: ['mute', 'reducedMotion'], release: ['mute', 'reducedMotion'] },
      { frame: 4, press: ['pause'], release: ['pause'] },
      { frame: 8, press: ['restart'], release: ['restart'] },
    ];
    const runtime = bootSimulation(12345, timeline);
    const uiToggles = Events.reader(runtime, UiToggleEvent);

    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).flow._tag).toBe('Playing');

    expect(stepFixedTicks(runtime, update, 2).ok).toBe(true);
    expect(uiToggles.take().map((e) => e.value._tag)).toEqual([
      'ToggleMute',
      'ToggleReducedMotion',
    ]);

    expect(stepFixedTicks(runtime, update, 2).ok).toBe(true);
    expect(Inspector.run(runtime, InspectViewState).flow._tag).toBe('Paused');

    expect(stepFixedTicks(runtime, update, 4).ok).toBe(true);
    const afterRestart = Inspector.run(runtime, InspectViewState);
    expect(afterRestart.flow._tag).toBe('Playing');
    expect(afterRestart.match.matchIndex).toBe(2);

    uiToggles.close();
  });

  it('round-trips JSON snapshots cleanly and replays bit-identically', () => {
    const timeline: Keyboard.Timeline<typeof KEY_BINDINGS> = [
      { frame: 1, press: ['primary'], release: ['primary'] },
      { frame: 15, press: ['pause'], release: ['pause'] },
      { frame: 25, press: ['pause'], release: ['pause'] },
      { frame: 40, press: ['restart'], release: ['restart'] },
    ];

    const report = assertDeterministicRun({
      createRuntime: () => bootSimulation(20261228, timeline),
      ticks: 60,
      step: (rt) => rt.tick(update),
      checkEveryTick: true,
      verifySnapshotRoundTrip: true,
    });
    expect(report.deterministic).toBe(true);

    const rt = bootSimulation(20261228, timeline);
    expect(stepFixedTicks(rt, update, 20).ok).toBe(true);
    const roundTrip = assertSnapshotRoundTrip(rt);
    expect(roundTrip.checksumBefore).toBe(roundTrip.checksumAfter);
  });
});
