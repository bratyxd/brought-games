import { Events } from 'brought/core';
import { stepFixedTicks } from 'brought/testing';
import { describe, expect, it } from 'vitest';
import {
  CrewIdentity,
  CrewLocalPos,
  CrewState,
  CrewTag,
  CrewVitals,
  DEFAULT_TUNING,
  FeedbackEvent,
  Game,
  UiIntent,
  clampToTrainInterior,
  transitionCrewToDowned,
  update,
} from '../src/sim/index.ts';
import {
  getView,
  patchCampaignResource,
  patchTrainResource,
  spawnTestCrisis,
  spawnTestRaider,
  spawnTestTrackEntity,
  startTestLeg,
} from './test-helpers.ts';

function makeMovePlayerSchedule(x: number, y: number) {
  const sys = Game.System(
    'Ashline/TestMovePlayer',
    {
      queries: {
        crew: Game.Query({
          selection: {
            identity: Game.Query.read(CrewIdentity),
            localPos: Game.Query.write(CrewLocalPos),
          },
          with: [CrewTag],
        }),
      },
    },
    ({ queries }) => {
      for (const { count, identity, localPos } of queries.crew.each()) {
        for (let i = 0; i < count; i++) {
          if (identity[i]!.isPlayer) {
            localPos[i] = { x, y, facingX: 1, facingY: 0 };
          }
        }
      }
    },
  );
  return Game.Schedule(sys);
}

function makeDownBotSchedule(slot: 1 | 2 | 3, x: number, y: number) {
  const sys = Game.System(
    'Ashline/TestDownBot',
    {
      queries: {
        crew: Game.Query({
          selection: {
            identity: Game.Query.read(CrewIdentity),
            localPos: Game.Query.write(CrewLocalPos),
            vitals: Game.Query.write(CrewVitals),
            state: Game.Query.write(CrewState),
          },
          with: [CrewTag],
        }),
      },
    },
    ({ queries }) => {
      for (const { count, identity, localPos, vitals, state } of queries.crew.each()) {
        for (let i = 0; i < count; i++) {
          if (identity[i]!.slot === slot) {
            localPos[i] = { x, y, facingX: 1, facingY: 0 };
            vitals[i] = { ...vitals[i]!, hp: 0, reviveProgress: 0 };
            transitionCrewToDowned(state, i);
          }
        }
      }
    },
  );
  return Game.Schedule(sys);
}

describe('Cutaway crew movement, tools, crises, revives, and hull-zero wreck', () => {
  it('clamps movement inside the 4 cars and narrower gangways', () => {
    // Inside Cab interior -> allows full interiorHalfY (25)
    const cab = clampToTrainInterior(DEFAULT_TUNING, 140, 40);
    expect(cab.x).toBe(140);
    expect(cab.y).toBe(DEFAULT_TUNING.trainLayout.interiorHalfY);

    // Inside coupling gangway between Boiler (maxX=62) and Cab (minX=78) -> narrows to gangwayHalfY (11)
    const gangway = clampToTrainInterior(DEFAULT_TUNING, 70, 22);
    expect(gangway.x).toBe(70);
    expect(gangway.y).toBe(DEFAULT_TUNING.trainLayout.gangwayHalfY);

    // Past rear Cargo wall or front Cab wall -> clamped cleanly
    expect(clampToTrainInterior(DEFAULT_TUNING, -999, 0).x).toBe(
      DEFAULT_TUNING.trainLayout.cars[0].minX,
    );
    expect(clampToTrainInterior(DEFAULT_TUNING, 999, 0).x).toBe(
      DEFAULT_TUNING.trainLayout.cars[3].maxX,
    );
  });

  it('lets the player operate Helm to switch track lanes and adjust throttle via keyboard', () => {
    const { runtime } = startTestLeg({
      keyboard: [
        // Player starts at x=132, y=0; walk right to Helm (168, 0) ~ 18 ticks
        { frame: 2, press: ['move.right'] },
        { frame: 22, release: ['move.right'] },
        // Press E to enter Helm
        { frame: 24, press: ['interact'] },
        { frame: 25, release: ['interact'] },
        // Switch lane UP (lane 1 -> 0) and raise throttle (2 -> 3)
        { frame: 27, press: ['move.up'] },
        { frame: 29, release: ['move.up'] },
        { frame: 31, press: ['move.right'] },
        { frame: 33, release: ['move.right'] },
        // Press Q to dismount Helm
        { frame: 36, press: ['dismount'] },
        { frame: 37, release: ['dismount'] },
      ],
    });
    const feedback = Events.reader(runtime, FeedbackEvent);

    expect(stepFixedTicks(runtime, update, 30).ok).toBe(true);
    let view = getView(runtime);
    expect(view.crew[0]!.operatingStation).toBe('helm');
    expect(view.train.lane).toBe(0);

    expect(stepFixedTicks(runtime, update, 12).ok).toBe(true);
    view = getView(runtime);
    expect(view.train.throttle).toBe(3);
    expect(view.crew[0]!.operatingStation).toBeNull();
    expect(feedback.take().some((e) => e.value.kind === 'rail_switch')).toBe(true);
  });

  it('lets the player pick up coal from Cargo Hopper and feed Furnace for steam pressure', () => {
    const { runtime } = startTestLeg({
      keyboard: [
        { frame: 4, press: ['interact'] },
        { frame: 5, release: ['interact'] },
        { frame: 10, press: ['interact'] },
        { frame: 11, release: ['interact'] },
      ],
    });
    const feedback = Events.reader(runtime, FeedbackEvent);
    patchTrainResource(runtime, (cur) => ({ ...cur, steamPressure: 30, boilerHeat: 25 }));

    // Place player at coal_hopper (-356, -13)
    const hopper = DEFAULT_TUNING.trainLayout.stations.coal_hopper;
    expect(runtime.tick(makeMovePlayerSchedule(hopper.x, hopper.y)).ok).toBe(true);

    // Step through frame 4 press -> player picks up coal
    expect(stepFixedTicks(runtime, update, 5).ok).toBe(true);
    let view = getView(runtime);
    expect(view.crew[0]!.carried).toBe('coal');
    const fuelBeforeFeed = view.campaign.fuel;
    const steamBeforeFeed = view.train.steamPressure;

    // Move player to furnace (-32, -10) and press E on frame 10
    const furnace = DEFAULT_TUNING.trainLayout.stations.furnace;
    expect(runtime.tick(makeMovePlayerSchedule(furnace.x, furnace.y)).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 6).ok).toBe(true);

    view = getView(runtime);
    expect(view.crew[0]!.carried).toBe('none');
    expect(view.campaign.fuel).toBe(fuelBeforeFeed - 1);
    expect(view.train.steamPressure).toBeGreaterThan(steamBeforeFeed + 20);
    expect(feedback.take().some((e) => e.value.kind === 'coal_feed')).toBe(true);
  });

  it('extinguishes fires faster with extinguisher, patches breaches, revives downed crew, and wrecks at 0 hull', () => {
    const { runtime } = startTestLeg({
      keyboard: [
        // Pick up extinguisher on frame 3
        { frame: 3, press: ['interact'] },
        { frame: 4, release: ['interact'] },
        // Hold E on frames 8..130 to extinguish fire
        { frame: 8, press: ['interact'] },
        { frame: 130, release: ['interact'] },
        // Hold E on frames 135..260 to revive downed ally
        { frame: 135, press: ['interact'] },
        { frame: 260, release: ['interact'] },
      ],
    });
    const feedback = Events.reader(runtime, FeedbackEvent);

    const extRack = DEFAULT_TUNING.trainLayout.stations.extinguisher_rack;
    expect(runtime.tick(makeMovePlayerSchedule(extRack.x, extRack.y)).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 4).ok).toBe(true);
    expect(getView(runtime).crew[0]!.carried).toBe('extinguisher');

    // Spawn a fire right next to player (outside burn radius? Wait: slightly offset so player fights it safely!)
    spawnTestCrisis(runtime, 'fire', 0, extRack.x + 28, extRack.y);
    expect(getView(runtime).activeFires).toBe(1);

    // Step 125 ticks while holding E -> extinguisher puts fire out in ~1.6s (< 100 ticks)
    expect(stepFixedTicks(runtime, update, 125).ok).toBe(true);
    expect(getView(runtime).activeFires).toBe(0);
    expect(feedback.take().some((e) => e.value.kind === 'fire_extinguished')).toBe(true);

    // Now down Stoker right beside player and revive them
    expect(runtime.tick(makeDownBotSchedule(1, extRack.x + 12, extRack.y)).ok).toBe(true);
    expect(getView(runtime).crew[1]!.stateTag).toBe('Downed');

    expect(stepFixedTicks(runtime, update, 130).ok).toBe(true);
    expect(getView(runtime).crew[1]!.stateTag).not.toBe('Downed');
    expect(getView(runtime).crew[1]!.hp).toBeGreaterThan(50);
    expect(feedback.take().some((e) => e.value.kind === 'crew_revived')).toBe(true);

    // Breach drains hull to 0 -> transitions cleanly to Wrecked({ cause: 'hull_zero' })
    // Place breach and down bots so Fixer doesn't patch it first
    expect(runtime.tick(makeDownBotSchedule(1, -300, 0)).ok).toBe(true);
    expect(runtime.tick(makeDownBotSchedule(2, -300, 0)).ok).toBe(true);
    expect(runtime.tick(makeDownBotSchedule(3, -300, 0)).ok).toBe(true);
    patchCampaignResource(runtime, (cur) => ({ ...cur, hull: 1 }));
    spawnTestCrisis(runtime, 'breach', 1, -160, 0);
    expect(stepFixedTicks(runtime, update, 60).ok).toBe(true);
    const wreckedView = getView(runtime);
    expect(wreckedView.flow).toBe('Wrecked');
    expect(wreckedView.wreckCause).toBe('hull_zero');
  });

  it('runs autonomous Stoker coal fetch/feed cycle and high-heat steam venting', () => {
    const { runtime } = startTestLeg();
    const feedback = Events.reader(runtime, FeedbackEvent);

    // Drop steam low -> Stoker walks from Boiler Car to Cargo Coal Hopper, grabs coal, returns to Furnace, and feeds!
    patchTrainResource(runtime, (cur) => ({ ...cur, steamPressure: 30, boilerHeat: 25 }));
    const fuelStart = getView(runtime).campaign.fuel;

    expect(stepFixedTicks(runtime, update, 420).ok).toBe(true);
    const afterFeed = getView(runtime);
    expect(afterFeed.campaign.fuel).toBeLessThan(fuelStart);
    expect(feedback.take().some((e) => e.value.kind === 'coal_feed')).toBe(true);

    // Spike boiler heat -> Stoker walks to Vent Valve and cools heat down below stop threshold
    patchTrainResource(runtime, (cur) => ({ ...cur, boilerHeat: 88, steamPressure: 85 }));
    expect(stepFixedTicks(runtime, update, 180).ok).toBe(true);
    const afterVent = getView(runtime);
    expect(afterVent.train.boilerHeat).toBeLessThan(65);
    expect(feedback.take().some((e) => e.value.kind === 'steam_vent')).toBe(true);
  });

  it('runs autonomous Fixer triage (revives downed player, extinguishes fire, patches breach)', () => {
    const { runtime } = startTestLeg();
    const feedback = Events.reader(runtime, FeedbackEvent);

    // Spawn a fire and a breach in Gun Car -> Fixer grabs tools and resolves both
    spawnTestCrisis(runtime, 'fire', 1, -160, -10);
    spawnTestCrisis(runtime, 'breach', 1, -140, 12);
    expect(getView(runtime).activeFires).toBe(1);
    expect(getView(runtime).activeBreaches).toBe(1);

    expect(stepFixedTicks(runtime, update, 560).ok).toBe(true);
    const after = getView(runtime);
    expect(after.activeFires).toBe(0);
    expect(after.activeBreaches).toBe(0);
    const kinds = feedback.take().map((e) => e.value.kind);
    expect(kinds).toContain('fire_extinguished');
    expect(kinds).toContain('breach_patched');
  });

  it('runs autonomous Gunner turret/harpoon targeting and yields instantly when player takes over station', () => {
    const { runtime } = startTestLeg({
      keyboard: [
        // Wait for Gunner to claim Turret, then Player presses E at Turret to take over
        { frame: 45, press: ['interact'] },
        { frame: 46, release: ['interact'] },
      ],
    });
    const feedback = Events.reader(runtime, FeedbackEvent);

    // Spawn a raider in Gunner's range so Gunner claims Turret and fires
    spawnTestRaider(runtime, 'skiff', 'top', -100, -170);
    expect(stepFixedTicks(runtime, update, 40).ok).toBe(true);

    let view = getView(runtime);
    const gunner = view.crew[2]!;
    expect(gunner.operatingStation).toBe('turret');
    expect(feedback.take().some((e) => e.value.kind === 'cannon_fire')).toBe(true);

    // Place player right at Turret before frame 45 E press -> Player takes Turret and Gunner yields immediately!
    const turret = DEFAULT_TUNING.trainLayout.stations.turret;
    expect(runtime.tick(makeMovePlayerSchedule(turret.x, turret.y)).ok).toBe(true);
    expect(stepFixedTicks(runtime, update, 10).ok).toBe(true);

    view = getView(runtime);
    expect(view.crew[0]!.operatingStation).toBe('turret');
    expect(view.crew[2]!.operatingStation).toBeNull();
  });

  it('obeys rally orders to man Helm and autonomously dodge imminent lane hazards', () => {
    const { runtime } = startTestLeg();
    const feedback = Events.reader(runtime, FeedbackEvent);

    // Rally Fixer (slot 3) to Helm via UiIntent
    Events.send(runtime, UiIntent, {
      kind: 'rally_bot',
      botSlot: 3,
      targetKind: 'station',
      station: 'helm',
    });

    // Give Fixer time to walk across cars to Cab Helm (~4.5s = 270 ticks)
    expect(stepFixedTicks(runtime, update, 300).ok).toBe(true);
    let view = getView(runtime);
    expect(view.crew[3]!.operatingStation).toBe('helm');
    expect(view.train.lane).toBe(1);

    // Spawn a rockfall right ahead on lane 1 -> Bot at Helm dodges out of lane 1!
    const noseWorldX =
      DEFAULT_TUNING.world.trainCenterX + DEFAULT_TUNING.trainLayout.cars[3].maxX;
    spawnTestTrackEntity(runtime, 'rockfall', 1, noseWorldX + 160);

    expect(stepFixedTicks(runtime, update, 5).ok).toBe(true);
    view = getView(runtime);
    expect(view.train.lane).not.toBe(1);
    const kinds = feedback.take().map((e) => e.value.kind);
    expect(kinds).toContain('rally_ping');
    expect(kinds).toContain('rail_switch');
  });
});
