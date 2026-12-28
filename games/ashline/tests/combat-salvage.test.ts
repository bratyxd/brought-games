import { Debug, Events, HostClock, Inspector, createNoopAudioService } from 'brought/core';
import { assertDeterministicRun, stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TUNING,
  FeedbackEvent,
  Game,
  TrackEntityData,
  TrackEntityTag,
  Transform2D,
  UiIntent,
  makeScriptedControls,
  makeSimulation,
  setup,
  update,
} from '../src/sim/index.ts';
import {
  downBots,
  getView,
  patchCampaignResource,
  patchTrainResource,
  spawnTestRaider,
  spawnTestTrackEntity,
  startTestLeg,
} from './test-helpers.ts';

const InspectObstacles = Game.Inspector(
  'Ashline/TestInspectObstacles',
  {
    queries: {
      track: Game.Query({
        selection: {
          data: Game.Query.read(TrackEntityData),
          transform: Game.Query.read(Transform2D.Transform),
        },
        with: [TrackEntityTag],
      }),
    },
  },
  ({ queries }) => {
    const out: Array<{ readonly kind: string; readonly lane: number; readonly x: number }> = [];
    for (const { count, data, transform } of queries.track.each()) {
      for (let i = 0; i < count; i++) {
        const d = data[i]!;
        if (d.kind === 'rockfall' || d.kind === 'broken_rail') {
          out.push({ kind: d.kind, lane: d.lane, x: transform[i]!.x });
        }
      }
    }
    return out;
  },
);

describe('Track hazards, raiders, turret combat, and harpoon salvage', () => {
  it('always leaves at least 1 open lane across obstacle bands on hardest difficulty leg', () => {
    const { runtime } = startTestLeg({ legId: 'brimstone_to_ironspire', seed: 0xfeedface });
    // Keep train alive and moving for 40 seconds (2400 ticks) checking every 20 ticks
    patchCampaignResource(runtime, (cur) => ({ ...cur, hull: 9999, maxHull: 9999, fuel: 30 }));
    for (let step = 0; step < 120; step++) {
      expect(stepFixedTicks(runtime, update, 20).ok).toBe(true);
      const view = getView(runtime);
      if (view.flow !== 'Running') break;

      const obs = Inspector.run(runtime, InspectObstacles);
      // Group obstacles within 140 world units of each other and verify no band blocks all 3 lanes
      for (const anchor of obs) {
        const lanes = new Set<number>();
        for (const other of obs) {
          if (Math.abs(other.x - anchor.x) <= 140) {
            lanes.add(other.lane);
          }
        }
        expect(lanes.size).toBeLessThan(3);
      }
    }
  });

  it('destroys raiders and rockfalls with Turret shells and awards raider scrap bounty', () => {
    const { runtime } = startTestLeg({ seed: 0x3333 });
    const feedback = Events.reader(runtime, FeedbackEvent);
    // Keep steam high so Gunner fires freely; delay ambient spawners
    patchTrainResource(runtime, (cur) => ({
      ...cur,
      steamPressure: 100,
      boilerHeat: 20,
      nextHazardAt: null,
      nextSalvageAt: null,
      nextRaiderAt: null,
    }));

    const scrapBefore = getView(runtime).campaign.scrap;
    spawnTestRaider(runtime, 'skiff', 'top', -140, -170);
    expect(getView(runtime).activeRaiders).toBe(1);

    // Gunner claims turret and blasts the skiff (~44 HP / 24 dmg = 2 hits)
    expect(stepFixedTicks(runtime, update, 180).ok).toBe(true);
    const afterSkiff = getView(runtime);
    expect(afterSkiff.activeRaiders).toBe(0);
    expect(afterSkiff.campaign.scrap).toBe(scrapBefore + DEFAULT_TUNING.enemiesAndLoot.skiffScrapBounty);
    expect(afterSkiff.train.legRaidersDestroyed).toBe(1);

    const kinds = feedback.take().map((e) => e.value.kind);
    expect(kinds).toContain('cannon_fire');
    expect(kinds).toContain('raider_hit');
    expect(kinds).toContain('raider_destroyed');

    // Also verify destructible rockfall ahead gets destroyed by turret shells
    patchTrainResource(runtime, (cur) => ({ ...cur, throttle: 0, steamPressure: 100 }));
    spawnTestTrackEntity(runtime, 'rockfall', 1, 140);
    expect(getView(runtime).activeTrackEntities).toBe(1);
    expect(stepFixedTicks(runtime, update, 180).ok).toBe(true);
    expect(getView(runtime).activeTrackEntities).toBe(0);
  });

  it('latches and reels Salvage Crates and Derelict Wrecks with Harpoon upgrade multiplier', () => {
    const { runtime } = startTestLeg({ seed: 0x4444 });
    const feedback = Events.reader(runtime, FeedbackEvent);

    // Give Harpoon Lv 3 (+50% scrap bonus) and pause ambient spawners
    patchCampaignResource(runtime, (cur) => ({
      ...cur,
      fuel: 10,
      upgrades: { ...cur.upgrades, harpoon: 3 },
    }));
    patchTrainResource(runtime, (cur) => ({
      ...cur,
      throttle: 0,
      steamPressure: 100,
      boilerHeat: 20,
      nextHazardAt: null,
      nextSalvageAt: null,
      nextRaiderAt: null,
    }));

    const before = getView(runtime);
    // Spawn a Derelict Wreck within Harpoon range on lower track
    spawnTestTrackEntity(runtime, 'derelict_wreck', 2, -160);

    // Gunner claims Harpoon, fires tether, and reels wreck in!
    expect(stepFixedTicks(runtime, update, 180).ok).toBe(true);
    const after = getView(runtime);
    const expectedScrap = Math.round(DEFAULT_TUNING.enemiesAndLoot.derelictWreckScrap * 1.5);
    expect(after.campaign.scrap).toBe(before.campaign.scrap + expectedScrap);
    expect(after.campaign.fuel).toBe(before.campaign.fuel + DEFAULT_TUNING.enemiesAndLoot.derelictWreckFuel);
    expect(after.train.legSalvageSnagged).toBe(1);

    const kinds = feedback.take().map((e) => e.value.kind);
    expect(kinds).toContain('harpoon_fire');
    expect(kinds).toContain('harpoon_snag');
  });

  it('applies rockfall/raider impacts to hull and transitions to Wrecked at 0 hull', () => {
    const { runtime } = startTestLeg({ seed: 0x5555 });
    const feedback = Events.reader(runtime, FeedbackEvent);
    downBots(runtime);

    patchCampaignResource(runtime, (cur) => ({ ...cur, hull: 20 }));
    patchTrainResource(runtime, (cur) => ({
      ...cur,
      lane: 1,
      throttle: 2,
      nextHazardAt: null,
      nextSalvageAt: null,
      nextRaiderAt: null,
    }));

    // Spawn rockfall directly in front of train nose on lane 1
    const noseX = DEFAULT_TUNING.world.trainCenterX + DEFAULT_TUNING.trainLayout.cars[3].maxX;
    spawnTestTrackEntity(runtime, 'rockfall', 1, noseX + 18);

    expect(stepFixedTicks(runtime, update, 20).ok).toBe(true);
    const view = getView(runtime);
    expect(view.flow).toBe('Wrecked');
    expect(view.wreckCause).toBe('hull_zero');
    const kinds = feedback.take().map((e) => e.value.kind);
    expect(kinds).toContain('hull_impact');
    expect(kinds).toContain('train_wrecked');
  });

  it('remains bit-identically deterministic across 420 active chaotic combat ticks', () => {
    const report = assertDeterministicRun({
      createRuntime: () => {
        const runtime = makeSimulation({
          seed: 0x7777cafe,
          audio: createNoopAudioService(),
          controls: makeScriptedControls([
            { frame: 5, press: ['move.right'] },
            { frame: 25, release: ['move.right'] },
            { frame: 26, press: ['interact'] },
            { frame: 27, release: ['interact'] },
            { frame: 60, press: ['move.up'] },
            { frame: 62, release: ['move.up'] },
            { frame: 120, press: ['rallyFixer'] },
            { frame: 121, release: ['rallyFixer'] },
            { frame: 210, press: ['move.down'] },
            { frame: 212, release: ['move.down'] },
          ]),
          debug: Debug.enable({ hostClock: HostClock.test() }),
        });
        expect(runtime.tick(setup).ok).toBe(true);
        Events.send(runtime, UiIntent, { kind: 'new_run' });
        expect(runtime.tick(update).ok).toBe(true);
        Events.send(runtime, UiIntent, { kind: 'select_leg', legId: 'cinder_to_slagworks' });
        Events.send(runtime, UiIntent, { kind: 'depart_leg' });
        expect(runtime.tick(update).ok).toBe(true);
        return runtime;
      },
      ticks: 420,
      step: (runtime) => runtime.tick(update),
      checkEveryTick: true,
      verifySnapshotRoundTrip: true,
    });
    expect(report.deterministic).toBe(true);
  });
});
