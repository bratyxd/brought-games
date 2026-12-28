import { Clock, Events, Inspector } from 'brought/core';
import { stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TUNING,
  FeedbackEvent,
  InspectViewState,
  applyVentBoilerTick,
  feedCoalToBoiler,
  stepTrainThrottle,
  trySwitchTrainLane,
  update,
} from '../src/sim/index.ts';
import {
  downBots,
  patchCampaignResource,
  patchTrainResource,
  readCampaignResource,
  readTrainResource,
  startTestLeg,
} from './test-helpers.ts';

describe('Train helm, propulsion, boiler, overheat/meltdown, and leg arrival', () => {
  it('enforces 3-lane bounds, lane switch cooldown, and 4 throttle notches', () => {
    const { runtime } = startTestLeg();
    const initial = readTrainResource(runtime);
    expect(initial.lane).toBe(1);
    expect(initial.throttle).toBe(2);

    const t0: Clock.Time<60> = { step: 10, hz: 60, dt: 1 / 60 };
    const up1 = trySwitchTrainLane(initial, -1, t0, DEFAULT_TUNING);
    expect(up1.switched).toBe(true);
    expect(up1.train.lane).toBe(0);

    // Immediate switch blocked by cooldown
    const blocked = trySwitchTrainLane(
      up1.train,
      1,
      { step: 15, hz: 60, dt: 1 / 60 },
      DEFAULT_TUNING,
    );
    expect(blocked.switched).toBe(false);
    expect(blocked.train.lane).toBe(0);

    // Past cooldown, bounds still prevent moving past lane 0
    const tAfter: Clock.Time<60> = { step: 70, hz: 60, dt: 1 / 60 };
    const oob = trySwitchTrainLane(up1.train, -1, tAfter, DEFAULT_TUNING);
    expect(oob.switched).toBe(false);
    expect(oob.train.lane).toBe(0);

    // Can move down to lane 1
    const down1 = trySwitchTrainLane(up1.train, 1, tAfter, DEFAULT_TUNING);
    expect(down1.switched).toBe(true);
    expect(down1.train.lane).toBe(1);

    // Throttle clamps [0, 3]
    const th3 = stepTrainThrottle(initial, 1);
    expect(th3.changed).toBe(true);
    expect(th3.train.throttle).toBe(3);
    expect(stepTrainThrottle(th3.train, 1).changed).toBe(false);

    let th = th3.train;
    th = stepTrainThrottle(th, -1).train;
    th = stepTrainThrottle(th, -1).train;
    th = stepTrainThrottle(th, -1).train;
    expect(th.throttle).toBe(0);
    expect(stepTrainThrottle(th, -1).changed).toBe(false);
  });

  it('scales speed with throttle, slides trainY smoothly, and enforces zero-fuel crawl floor', () => {
    const { runtime } = startTestLeg();
    patchTrainResource(runtime, (cur) => ({ ...cur, lane: 0, throttle: 3 }));

    expect(stepFixedTicks(runtime, update, 30).ok).toBe(true);
    const fastView = Inspector.run(runtime, InspectViewState);
    expect(fastView.train.trainY).toBeLessThan(0);
    expect(fastView.train.distanceMeters).toBeGreaterThan(5);
    const highSpeed = fastView.train.speedWorldPerSec;

    // Drop to Crawl (notch 0) and confirm speed slows markedly
    patchTrainResource(runtime, (cur) => ({ ...cur, throttle: 0 }));
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    const slowSpeed = Inspector.run(runtime, InspectViewState).train.speedWorldPerSec;
    expect(slowSpeed).toBeLessThan(highSpeed * 0.4);

    // Zero fuel + zero steam still maintains zero-fuel emergency crawl floor
    patchCampaignResource(runtime, (cur) => ({ ...cur, fuel: 0 }));
    patchTrainResource(runtime, (cur) => ({ ...cur, throttle: 0, steamPressure: 0 }));
    expect(stepFixedTicks(runtime, update, 1).ok).toBe(true);
    const floorView = Inspector.run(runtime, InspectViewState);
    const expectedFloor =
      DEFAULT_TUNING.propulsion.baseSpeedWorldPerSec * DEFAULT_TUNING.propulsion.zeroFuelSpeedFloor;
    expect(floorView.train.speedWorldPerSec).toBeGreaterThanOrEqual(expectedFloor - 0.01);
  });

  it('applies coal steam/heat gains, boiler upgrades, and venting cooling', () => {
    const { runtime } = startTestLeg();
    const camp = readCampaignResource(runtime);
    const train = readTrainResource(runtime);
    const lowSteamTrain = { ...train, steamPressure: 20, boilerHeat: 40 };

    const fedLv1 = feedCoalToBoiler(lowSteamTrain, camp, DEFAULT_TUNING);
    expect(fedLv1.steamGain).toBe(DEFAULT_TUNING.boiler.coalSteamGain);
    expect(fedLv1.train.steamPressure).toBe(20 + DEFAULT_TUNING.boiler.coalSteamGain);
    expect(fedLv1.train.boilerHeat).toBe(40 + DEFAULT_TUNING.boiler.coalHeatGain);

    // Boiler Lv 3 yields more steam and less heat spike
    const lv3Camp = { ...camp, upgrades: { ...camp.upgrades, boiler: 3 } };
    const fedLv3 = feedCoalToBoiler(lowSteamTrain, lv3Camp, DEFAULT_TUNING);
    expect(fedLv3.steamGain).toBeGreaterThan(fedLv1.steamGain);
    expect(fedLv3.heatGain).toBeLessThan(fedLv1.heatGain);

    // Venting cools heat rapidly; breach slows cooling
    const hotTrain = { ...train, boilerHeat: 90, steamPressure: 60 };
    const ventedClean = applyVentBoilerTick(hotTrain, 1, DEFAULT_TUNING, false);
    const ventedBreached = applyVentBoilerTick(hotTrain, 1, DEFAULT_TUNING, true);
    expect(ventedClean.boilerHeat).toBeLessThan(hotTrain.boilerHeat);
    expect(ventedClean.boilerHeat).toBeLessThan(ventedBreached.boilerHeat);
    expect(ventedClean.ventingActive).toBe(true);
  });

  it('spawns furnace fires on sustained overheat and triggers meltdown after grace period', () => {
    const { runtime } = startTestLeg({ legId: 'brimstone_to_ironspire' });
    const feedback = Events.reader(runtime, FeedbackEvent);

    // Isolate boiler meltdown from autonomous Stoker venting / Fixer firefighting
    downBots(runtime);

    patchTrainResource(runtime, (cur) => ({
      ...cur,
      throttle: 3,
      boilerHeat: 90,
      steamPressure: 100,
    }));

    // Advance 5.7 seconds (342 ticks) -> overheatFireIntervalSec (5.5s) elapsed, fire spawns while meltdown grace still ticking
    expect(stepFixedTicks(runtime, update, 342).ok).toBe(true);
    let view = Inspector.run(runtime, InspectViewState);
    expect(view.flow).toBe('Running');
    expect(view.activeFires).toBeGreaterThanOrEqual(1);
    expect(view.train.meltdownRemainingSec).not.toBeNull();

    // Advance another 1.5 seconds (90 ticks) -> meltdown grace completes
    expect(stepFixedTicks(runtime, update, 90).ok).toBe(true);
    view = Inspector.run(runtime, InspectViewState);
    expect(view.flow).toBe('Wrecked');
    expect(view.wreckCause).toBe('meltdown');

    const kinds = feedback.take().map((e) => e.value.kind);
    expect(kinds).toContain('overheat_warn');
    expect(kinds).toContain('fire_ignited');
    expect(kinds).toContain('train_wrecked');
  });

  it('completes leg on reaching target distance, awards rewards, boosts town prosperity, and enters Workshop', () => {
    const { runtime } = startTestLeg({ legId: 'cinder_to_rustwater' });
    const feedback = Events.reader(runtime, FeedbackEvent);
    const before = Inspector.run(runtime, InspectViewState);
    const startScrap = before.campaign.scrap;
    const startFuel = before.campaign.fuel;
    expect(before.campaign.townProsperity.rustwater).toBe(0);

    patchTrainResource(runtime, (cur) => ({
      ...cur,
      distanceMeters: cur.targetDistanceMeters - 1,
      throttle: 2,
      steamPressure: 80,
      boilerHeat: 25,
    }));

    expect(stepFixedTicks(runtime, update, 15).ok).toBe(true);
    const after = Inspector.run(runtime, InspectViewState);
    expect(after.flow).toBe('Workshop');
    expect(after.campaign.currentTownId).toBe('rustwater');
    expect(after.campaign.legsCompleted).toBe(1);
    expect(after.campaign.townProsperity.rustwater).toBe(1);
    expect(after.campaign.scrap).toBe(startScrap + 65);
    expect(after.campaign.fuel).toBe(Math.min(after.campaign.maxFuel, startFuel + 4));
    expect(after.crew.length).toBe(0);

    const kinds = feedback.take().map((e) => e.value.kind);
    expect(kinds).toContain('leg_complete');
    expect(kinds).toContain('autosave_ready');
  });
});
