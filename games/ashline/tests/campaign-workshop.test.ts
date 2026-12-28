import { Debug, Events, HostClock, createNoopAudioService } from 'brought/core';
import { assertSnapshotRoundTrip, stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TUNING,
  FeedbackEvent,
  UiIntent,
  getDiscountedCost,
  getHarpoonRange,
  getHarpoonReelSec,
  getHarpoonScrapMultiplier,
  getMaxHull,
  getMaxSteam,
  getTurretCooldownSec,
  getTurretDamage,
  makeScriptedControls,
  makeSimulation,
  setup,
  update,
  type GameRuntime,
} from '../src/sim/index.ts';
import {
  clearSavedSnapshot,
  peekSavedSnapshot,
  restoreSavedSnapshot,
  saveRunSnapshot,
  type StorageLike,
} from '../src/view/persistence.ts';
import {
  downBots,
  getView,
  patchCampaignResource,
  patchTrainResource,
  spawnTestCrisis,
  startTestLeg,
} from './test-helpers.ts';

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function arriveCurrentLeg(runtime: GameRuntime) {
  patchTrainResource(runtime, (cur) => ({
    ...cur,
    distanceMeters: cur.targetDistanceMeters - 0.5,
    throttle: 2,
    steamPressure: 90,
    boilerHeat: 25,
    nextHazardAt: null,
    nextSalvageAt: null,
    nextRaiderAt: null,
  }));
  expect(stepFixedTicks(runtime, update, 15).ok).toBe(true);
  expect(getView(runtime).flow).toBe('Workshop');
}

describe('Outpost Workshop upgrades, Retry Leg, campaign milestones, and local Snapshot persistence', () => {
  it('applies town prosperity discounts and validates all 6 Workshop purchases', () => {
    const { runtime } = startTestLeg({ legId: 'cinder_to_rustwater' });
    const feedback = Events.reader(runtime, FeedbackEvent);

    // Arrive at Rustwater -> prosperity becomes 1 (10% discount!)
    arriveCurrentLeg(runtime);
    expect(getView(runtime).campaign.townProsperity.rustwater).toBe(1);

    // Give generous scrap and damaged hull + low fuel to exercise every purchase
    patchCampaignResource(runtime, (cur) => ({
      ...cur,
      scrap: 900,
      fuel: 8,
      hull: 50,
    }));

    const before = getView(runtime);
    const repairCost = getDiscountedCost(DEFAULT_TUNING.campaign.repairHullCost, 1, DEFAULT_TUNING);
    expect(repairCost).toBeLessThan(DEFAULT_TUNING.campaign.repairHullCost);

    Events.send(runtime, UiIntent, { kind: 'buy_repair_hull' });
    Events.send(runtime, UiIntent, { kind: 'buy_fuel' });
    Events.send(runtime, UiIntent, { kind: 'buy_upgrade', upgrade: 'boiler' });
    Events.send(runtime, UiIntent, { kind: 'buy_upgrade', upgrade: 'turret' });
    Events.send(runtime, UiIntent, { kind: 'buy_upgrade', upgrade: 'armor' });
    Events.send(runtime, UiIntent, { kind: 'buy_upgrade', upgrade: 'harpoon' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);

    const after = getView(runtime);
    expect(after.campaign.upgrades).toEqual({ boiler: 2, turret: 2, armor: 2, harpoon: 2 });
    expect(after.campaign.maxHull).toBe(getMaxHull(DEFAULT_TUNING, after.campaign.upgrades));
    expect(after.campaign.hull).toBe(
      50 + DEFAULT_TUNING.campaign.repairHullAmount + DEFAULT_TUNING.hull.hullPerArmorLevel,
    );
    expect(after.campaign.fuel).toBe(8 + DEFAULT_TUNING.campaign.buyFuelAmount);
    expect(after.campaign.scrap).toBeLessThan(before.campaign.scrap);

    // Verify all 4 upgrades scale real gameplay stats
    expect(getMaxSteam(DEFAULT_TUNING, after.campaign.upgrades)).toBeGreaterThan(
      getMaxSteam(DEFAULT_TUNING, before.campaign.upgrades),
    );
    expect(getTurretDamage(DEFAULT_TUNING, after.campaign.upgrades)).toBeGreaterThan(
      getTurretDamage(DEFAULT_TUNING, before.campaign.upgrades),
    );
    expect(getTurretCooldownSec(DEFAULT_TUNING, after.campaign.upgrades)).toBeLessThan(
      getTurretCooldownSec(DEFAULT_TUNING, before.campaign.upgrades),
    );
    expect(getHarpoonRange(DEFAULT_TUNING, after.campaign.upgrades)).toBeGreaterThan(
      getHarpoonRange(DEFAULT_TUNING, before.campaign.upgrades),
    );
    expect(getHarpoonReelSec(DEFAULT_TUNING, after.campaign.upgrades)).toBeLessThan(
      getHarpoonReelSec(DEFAULT_TUNING, before.campaign.upgrades),
    );
    expect(getHarpoonScrapMultiplier(DEFAULT_TUNING, after.campaign.upgrades)).toBeGreaterThan(1);

    // Max-level cap (4) and insufficient scrap both reject cleanly
    patchCampaignResource(runtime, (cur) => ({
      ...cur,
      scrap: 5,
      upgrades: { ...cur.upgrades, boiler: 4 },
    }));
    Events.send(runtime, UiIntent, { kind: 'buy_upgrade', upgrade: 'boiler' });
    Events.send(runtime, UiIntent, { kind: 'buy_upgrade', upgrade: 'turret' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    expect(getView(runtime).campaign.upgrades.boiler).toBe(4);
    expect(getView(runtime).campaign.upgrades.turret).toBe(2);
    expect(feedback.take().some((e) => e.value.kind === 'upgrade_bought')).toBe(true);
  });

  it('restores leg-start resources on Wrecked -> Retry Leg while preserving persistent upgrades & prosperity', () => {
    const { runtime } = startTestLeg({ legId: 'cinder_to_rustwater' });
    arriveCurrentLeg(runtime);

    // Upgrade Armor at Rustwater, then depart toward Brimstone
    patchCampaignResource(runtime, (cur) => ({ ...cur, scrap: 200, fuel: 15 }));
    Events.send(runtime, UiIntent, { kind: 'buy_upgrade', upgrade: 'armor' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    const scrapAtDepart = getView(runtime).campaign.scrap;
    const fuelAtDepart = getView(runtime).campaign.fuel;
    const hullAtDepart = getView(runtime).campaign.hull;

    Events.send(runtime, UiIntent, { kind: 'open_route_map' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    Events.send(runtime, UiIntent, { kind: 'select_leg', legId: 'rustwater_to_brimstone' });
    Events.send(runtime, UiIntent, { kind: 'depart_leg' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);

    // Spend fuel & take fatal hull damage mid-leg -> Wrecked
    downBots(runtime);
    patchCampaignResource(runtime, (cur) => ({ ...cur, fuel: 2, scrap: scrapAtDepart + 99, hull: 1 }));
    spawnTestCrisis(runtime, 'breach', 1, -160, 0);
    expect(stepFixedTicks(runtime, update, 45).ok).toBe(true);
    expect(getView(runtime).flow).toBe('Wrecked');

    // Retry Leg restores exact leg-start scrap/fuel/hull while keeping Armor Lv2 & Rustwater prosperity 1!
    Events.send(runtime, UiIntent, { kind: 'retry_leg' });
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    const retried = getView(runtime);
    expect(retried.flow).toBe('Running');
    expect(retried.campaign.scrap).toBe(scrapAtDepart);
    expect(retried.campaign.fuel).toBe(fuelAtDepart);
    expect(retried.campaign.hull).toBe(hullAtDepart);
    expect(retried.campaign.upgrades.armor).toBe(2);
    expect(retried.campaign.townProsperity.rustwater).toBe(1);
    expect(retried.crew.length).toBe(4);
  });

  it('tracks Frontier Network Restored milestone across all 4 non-starting outposts and persists cleanly via Snapshot', () => {
    const storage = makeMemoryStorage();
    const { runtime } = startTestLeg({ legId: 'cinder_to_rustwater' });

    const runLeg = (legId: string) => {
      Events.send(runtime, UiIntent, { kind: 'open_route_map' });
      expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
      Events.send(runtime, UiIntent, { kind: 'select_leg', legId });
      Events.send(runtime, UiIntent, { kind: 'depart_leg' });
      expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
      arriveCurrentLeg(runtime);
    };

    // Leg 1: Cinderpost -> Rustwater
    arriveCurrentLeg(runtime);
    // Leg 2: Rustwater -> Brimstone
    runLeg('rustwater_to_brimstone');
    // Leg 3: Brimstone -> Slagworks
    runLeg('brimstone_to_slagworks');
    // Leg 4: Slagworks -> Ironspire
    runLeg('slagworks_to_ironspire');

    const completed = getView(runtime);
    expect(completed.campaign.legsCompleted).toBe(4);
    expect(completed.campaign.currentTownId).toBe('ironspire');
    expect(completed.campaign.frontierConnected).toBe(true);

    // Verify full Snapshot round-trip via brought/testing + persistence.ts
    const rtReport = assertSnapshotRoundTrip(runtime);
    expect(rtReport.checksumAfter).toBe(rtReport.checksumBefore);

    expect(saveRunSnapshot(runtime, storage)).toBe(true);
    const summary = peekSavedSnapshot(storage);
    expect(summary).not.toBeNull();
    expect(summary!.townId).toBe('ironspire');
    expect(summary!.legsCompleted).toBe(4);
    expect(summary!.frontierConnected).toBe(true);

    // Restore into a brand-new runtime (simulating browser reload -> Title -> Continue Saved Train)
    const freshRuntime = makeSimulation({
      seed: 0x0,
      audio: createNoopAudioService(),
      controls: makeScriptedControls(),
      debug: Debug.enable({ hostClock: HostClock.test() }),
    });
    expect(freshRuntime.tick(setup).ok).toBe(true);
    expect(getView(freshRuntime).flow).toBe('Title');

    expect(restoreSavedSnapshot(freshRuntime, storage)).toBe(true);
    const restoredView = getView(freshRuntime);
    expect(restoredView.flow).toBe('Workshop');
    expect(restoredView.campaign.currentTownId).toBe('ironspire');
    expect(restoredView.campaign.legsCompleted).toBe(4);
    expect(restoredView.campaign.frontierConnected).toBe(true);

    // Corrupt save fails safely without throwing
    storage.setItem('ashline.save.v1', '{not valid json');
    expect(peekSavedSnapshot(storage)).toBeNull();
    expect(restoreSavedSnapshot(freshRuntime, storage)).toBe(false);

    clearSavedSnapshot(storage);
    expect(peekSavedSnapshot(storage)).toBeNull();
  });
});
