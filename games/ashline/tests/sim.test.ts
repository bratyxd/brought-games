import { Debug, HostClock, Inspector, Snapshot } from '@typeonce/ritmo';
import { describe, expect, it } from 'vitest';
import { InspectViewState, makeSimulation, setup, update } from '../src/sim/index.ts';

function runHeadless(ticks: number) {
  const runtime = makeSimulation({
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });
  const init = runtime.tick(setup);
  expect(init.ok).toBe(true);

  for (let i = 0; i < ticks; i++) {
    const stepped = runtime.tick(update);
    expect(stepped.ok).toBe(true);
  }
  return runtime;
}

describe('simulation determinism and snapshot round-trip', () => {
  it('produces identical checksums across independent headless runs', () => {
    const runA = runHeadless(120);
    const runB = runHeadless(120);

    const hashA = Snapshot.checksum(runA);
    const hashB = Snapshot.checksum(runB);
    expect(hashA.ok).toBe(true);
    expect(hashB.ok).toBe(true);
    if (hashA.ok && hashB.ok) {
      expect(hashA.value).toBe(hashB.value);
    }

    const view = Inspector.run(runA, InspectViewState);
    expect(view.ticks).toBe(120);
    expect(view.elapsed).toBe(2);
    expect(view.actors2D.length).toBe(1);
    
  });

  it('saves and restores cleanly through JSON', () => {
    const original = runHeadless(60);
    const saved = Snapshot.save(original);
    expect(saved.ok).toBe(true);
    if (!saved.ok) {
      return;
    }

    const serialized = JSON.parse(JSON.stringify(saved.value)) as unknown;
    const restoredRuntime = makeSimulation();
    const restored = Snapshot.restore(restoredRuntime, serialized);
    expect(restored.ok).toBe(true);

    const beforeHash = Snapshot.checksum(original);
    const afterHash = Snapshot.checksum(restoredRuntime);
    expect(beforeHash.ok && afterHash.ok).toBe(true);
    if (beforeHash.ok && afterHash.ok) {
      expect(afterHash.value).toBe(beforeHash.value);
    }
  });
});
