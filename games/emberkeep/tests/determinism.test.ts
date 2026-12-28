import { Debug, Events, HostClock, Inspector, Snapshot } from 'brought/core';
import {
  assertDeterministicRun,
  assertSnapshotRoundTrip,
  stepFixedTicks,
} from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  AimActionIntent,
  InspectViewState,
  UiIntent,
  makeScriptedControls,
  makeSimulation,
  setup,
  update,
} from '../src/sim/index.ts';

function createScriptedRunRuntime(seed = 0x51a7001) {
  const runtime = makeSimulation({
    seed,
    controls: makeScriptedControls([
      { frame: 0, press: ['confirm'] },
      // Step north from (232, 184) to the east road (y = 160), then sprint east into Ashen Woods!
      { frame: 1, press: ['move.up'] },
      { frame: 20, release: ['move.up'], press: ['move.right'] },
      { frame: 50, press: ['dash'] },
      { frame: 51, release: ['dash'] },
      { frame: 130, press: ['dash'] },
      { frame: 131, release: ['dash'] },
      // Fight inside Ashen Woods with slashes, dashes, and shield parries
      { frame: 220, press: ['attack'] },
      { frame: 221, release: ['attack'] },
      { frame: 250, press: ['shield'] },
      { frame: 270, release: ['shield'] },
      { frame: 280, press: ['attack'] },
      { frame: 281, release: ['attack'] },
      { frame: 310, release: ['move.right'], press: ['move.up'] },
      { frame: 360, release: ['move.up'], press: ['pause'] },
      { frame: 361, release: ['pause'] },
      { frame: 375, press: ['pause'] },
      { frame: 376, release: ['pause'] },
    ]),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  expect(runtime.tick(setup).ok).toBe(true);
  return runtime;
}

describe('Emberkeep end-to-end determinism and mid-combat snapshot round-trip', () => {
  it('replays a 400-tick multi-zone combat + pause run bit-identically on every single tick', () => {
    const report = assertDeterministicRun({
      createRuntime: () => createScriptedRunRuntime(0x51a7001),
      ticks: 400,
      step: (rt, tickIndex) => {
        if (tickIndex === 240) {
          Events.send(rt, AimActionIntent, { _tag: 'attack', dirX: 1, dirY: 0 });
        }
        if (tickIndex === 300) {
          Events.send(rt, UiIntent, { _tag: 'usePotion' });
        }
        return rt.tick(update);
      },
      checkEveryTick: true,
      verifySnapshotRoundTrip: true,
    });

    expect(report.deterministic).toBe(true);
    expect(report.ticksExecuted).toBe(400);
    expect(report.divergedAtTick).toBeNull();
  });

  it('keeps post-restore combat ticks bit-identical after mid-combat JSON snapshot round-trip', () => {
    const rtOriginal = createScriptedRunRuntime(0x987654);
    expect(stepFixedTicks(rtOriginal, update, 260).ok).toBe(true);

    // Ensure the knight actually entered Ashen Woods with live combat entities
    const midView = Inspector.run(rtOriginal, InspectViewState);
    expect(midView.zoneId).toBe('woods');

    const roundTrip = assertSnapshotRoundTrip(rtOriginal);
    expect(roundTrip.checksumBefore).toBe(roundTrip.checksumAfter);

    // Restore into a fresh runtime with identical remaining inputs and tick 100 more ticks
    const rtRestored = makeSimulation({
      seed: 0x987654,
      controls: makeScriptedControls([
        { frame: 10, press: ['attack'] },
        { frame: 11, release: ['attack'] },
        { frame: 35, press: ['shield'] },
        { frame: 55, release: ['shield'] },
      ]),
    });
    const restoreRes = Snapshot.restore(rtRestored, JSON.parse(roundTrip.json) as unknown);
    expect(restoreRes.ok).toBe(true);

    // Step rtRestored and compare against a second fresh restore to verify continued bit-exactness
    const rtRestoredB = makeSimulation({
      seed: 0x987654,
      controls: makeScriptedControls([
        { frame: 10, press: ['attack'] },
        { frame: 11, release: ['attack'] },
        { frame: 35, press: ['shield'] },
        { frame: 55, release: ['shield'] },
      ]),
    });
    const restoreResB = Snapshot.restore(rtRestoredB, JSON.parse(roundTrip.json) as unknown);
    expect(restoreResB.ok).toBe(true);

    expect(stepFixedTicks(rtRestored, update, 100).ok).toBe(true);
    expect(stepFixedTicks(rtRestoredB, update, 100).ok).toBe(true);

    const hashA = Snapshot.checksum(rtRestored);
    const hashB = Snapshot.checksum(rtRestoredB);
    expect(hashA.ok && hashB.ok).toBe(true);
    if (hashA.ok && hashB.ok) {
      expect(hashA.value).toBe(hashB.value);
    }
  });
});
