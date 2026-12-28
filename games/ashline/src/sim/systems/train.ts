import { Clock, Command, Random } from 'brought/core';
import type { CarIndex, LaneIndex, ThrottleNotch } from '../../data/schemas.ts';
import {
  clamp,
  createEmptyOccupancy,
  findLegById,
  findOutgoingLegs,
  getStationWorldPos,
  getTrainLocalToWorld,
  ignoreTransitionResult,
  isFrontierConnected,
  makeDuration,
  type TuningView,
} from '../helpers.ts';
import {
  CampaignState,
  CrisisData,
  CrisisRenderable,
  CrisisTag,
  CrisisVisual,
  FeedbackEvent,
  Frontier,
  Game,
  GameFlow,
  LegEntities,
  Rng,
  StationOccupancy,
  Time,
  TrainState,
  Transform2D,
  Tuning,
  type CampaignStateData,
  type FeedbackEventPayload,
  type TrainStateData,
} from '../schema.ts';

export function buildCrisisSpawnDraft(
  tuning: TuningView,
  trainY: number,
  time: Clock.Time<60>,
  kind: 'fire' | 'breach',
  carIndex: CarIndex,
  localX: number,
  localY: number,
) {
  const world = getTrainLocalToWorld(tuning, trainY, localX, localY);
  const transform = { x: world.x, y: world.y, rotation: 0, scaleX: 1, scaleY: 1 };
  const spreadAt =
    kind === 'fire' ? Clock.deadline(time, makeDuration(tuning.crew.fireSpreadSec)) : null;
  return Game.Command.spawn(
    [CrisisTag, {}],
    [
      CrisisData,
      {
        kind,
        carIndex,
        localX,
        localY,
        progress: 0,
        spreadAt,
      },
    ],
    [Transform2D.Transform, transform],
    [Transform2D.PreviousTransform, transform],
    [CrisisRenderable, { kind }],
    [CrisisVisual, { progress: 0, intensity: 1 }],
  );
}

/**
 * Attempts to switch the train one lane up (`delta = -1`) or down (`delta = +1`).
 * Respects `laneSwitchReadyAt` cooldown and 3-lane bounds `[0, 2]`.
 */
export function trySwitchTrainLane(
  train: TrainStateData,
  delta: -1 | 1,
  time: Clock.Time<60>,
  tuning: TuningView,
): { readonly train: TrainStateData; readonly switched: boolean } {
  if (train.laneSwitchReadyAt !== null && !Clock.reached(time, train.laneSwitchReadyAt)) {
    return { train, switched: false };
  }
  const rawLane = train.lane + delta;
  if (rawLane < 0 || rawLane > 2) {
    return { train, switched: false };
  }
  const nextLane = rawLane as LaneIndex;
  return {
    train: {
      ...train,
      lane: nextLane,
      laneSwitchReadyAt: Clock.deadline(time, makeDuration(tuning.propulsion.laneSwitchCooldownSec)),
    },
    switched: true,
  };
}

/**
 * Steps throttle notch within `[0, 3]`.
 */
export function stepTrainThrottle(
  train: TrainStateData,
  delta: -1 | 1,
): { readonly train: TrainStateData; readonly changed: boolean } {
  const raw = train.throttle + delta;
  const clamped = clamp(raw, 0, 3) as ThrottleNotch;
  if (clamped === train.throttle) {
    return { train, changed: false };
  }
  return {
    train: { ...train, throttle: clamped },
    changed: true,
  };
}

/**
 * Feeds one unit of coal into the furnace, increasing steam pressure and boiler heat.
 * Boiler upgrade levels boost steam gained and reduce heat spike.
 */
export function feedCoalToBoiler(
  train: TrainStateData,
  campaign: CampaignStateData,
  tuning: TuningView,
): {
  readonly train: TrainStateData;
  readonly steamGain: number;
  readonly heatGain: number;
} {
  const bonusLevels = Math.max(0, campaign.upgrades.boiler - 1);
  const steamGain = tuning.boiler.coalSteamGain + bonusLevels * tuning.boiler.coalSteamBonusPerLevel;
  const heatGain = Math.max(
    4,
    tuning.boiler.coalHeatGain - bonusLevels * tuning.boiler.coalHeatReductionPerLevel,
  );
  const nextSteam = clamp(train.steamPressure + steamGain, 0, train.maxSteam);
  const nextHeat = clamp(train.boilerHeat + heatGain, 0, tuning.boiler.maxHeat);
  return {
    train: {
      ...train,
      steamPressure: nextSteam,
      boilerHeat: nextHeat,
    },
    steamGain,
    heatGain,
  };
}

/**
 * Applies one tick of active steam venting at the Vent Valve.
 * Efficiency slows if Car 2 (boiler car) has an active hull breach.
 */
export function applyVentBoilerTick(
  train: TrainStateData,
  dt: number,
  tuning: TuningView,
  boilerCarHasBreach: boolean,
): TrainStateData {
  const eff = boilerCarHasBreach ? tuning.hull.breachStationSlowFactor : 1;
  const nextHeat = clamp(train.boilerHeat - tuning.boiler.ventHeatPerSec * eff * dt, 0, tuning.boiler.maxHeat);
  const nextSteam = clamp(train.steamPressure - tuning.boiler.ventSteamCostPerSec * dt, 0, train.maxSteam);
  return {
    ...train,
    boilerHeat: nextHeat,
    steamPressure: nextSteam,
    ventingActive: true,
    meltdownAt: nextHeat < tuning.boiler.maxHeat ? null : train.meltdownAt,
  };
}

export const SnapshotPrevTransforms = Game.System(
  'Ashline/SnapshotPrevTransforms',
  {
    resources: {
      train: Game.System.writeResource(TrainState),
    },
    queries: {
      transforms: Game.Query({
        selection: {
          current: Game.Query.read(Transform2D.Transform),
          previous: Game.Query.write(Transform2D.PreviousTransform),
        },
      }),
    },
  },
  ({ resources, queries }) => {
    const train = resources.train.get();
    resources.train.set({
      ...train,
      prevTrainY: train.trainY,
      prevDistanceMeters: train.distanceMeters,
      ventingActive: false,
    });

    for (const { count, current, previous } of queries.transforms.each()) {
      for (let i = 0; i < count; i++) {
        previous[i] = current[i]!;
      }
    }
  },
);

export const StepTrainPropulsionAndBoiler = Game.System(
  'Ashline/StepTrainPropulsionAndBoiler',
  {
    resources: {
      time: Game.System.readResource(Time),
      tuning: Game.System.readResource(Tuning),
      frontier: Game.System.readResource(Frontier),
      rng: Game.System.writeResource(Rng),
      campaign: Game.System.writeResource(CampaignState),
      train: Game.System.writeResource(TrainState),
      occupancy: Game.System.writeResource(StationOccupancy),
    },
    nextMachines: {
      flow: Game.System.nextState(GameFlow),
    },
    events: {
      feedback: Game.System.writeEvent(FeedbackEvent),
    },
    queries: {
      crises: Game.Query({
        selection: {
          data: Game.Query.read(CrisisData),
        },
        with: [CrisisTag],
      }),
    },
    commands: Command.allow(
      Command.despawnsScope(LegEntities),
      Command.spawns(
        CrisisTag,
        CrisisData,
        Transform2D.Transform,
        Transform2D.PreviousTransform,
        CrisisRenderable,
        CrisisVisual,
      ),
    ),
  },
  ({ resources, nextMachines, events, queries, commands }) => {
    const time = resources.time.get();
    const dt = time.dt;
    if (dt <= 0) {
      return;
    }

    const tuning = resources.tuning.get();
    const frontier = resources.frontier.get();
    const campaign = resources.campaign.get();
    const train = resources.train.get();
    const leg = findLegById(frontier, train.activeLegId);

    // 1. Speed & distance
    const throttleMult = tuning.propulsion.throttleMultipliers[train.throttle];
    const steamRatio = train.maxSteam > 0 ? clamp(train.steamPressure / train.maxSteam, 0, 1) : 0;
    const steamFactor =
      tuning.propulsion.minSteamSpeedFactor +
      (1 - tuning.propulsion.minSteamSpeedFactor) * steamRatio;

    let speedWorldPerSec = tuning.propulsion.baseSpeedWorldPerSec * throttleMult * steamFactor;
    if (campaign.fuel === 0 && train.steamPressure <= 0.5) {
      const floorSpeed = tuning.propulsion.baseSpeedWorldPerSec * tuning.propulsion.zeroFuelSpeedFloor;
      speedWorldPerSec = Math.max(speedWorldPerSec, floorSpeed);
    }

    const nextDistance = train.distanceMeters + speedWorldPerSec * dt * tuning.world.metersPerWorldUnit;

    // 2. Smooth lane Y transition
    const targetY = tuning.world.laneYs[train.lane];
    const dy = targetY - train.trainY;
    const maxSlide = tuning.propulsion.laneSlideSpeedWorldPerSec * dt;
    const nextTrainY =
      Math.abs(dy) <= maxSlide ? targetY : train.trainY + (dy > 0 ? maxSlide : -maxSlide);

    // 3. Steam drain & boiler heat
    const steamDrain = tuning.boiler.steamDrainByThrottle[train.throttle] * dt;
    const nextSteam = clamp(train.steamPressure - steamDrain, 0, train.maxSteam);

    const heatRate = tuning.boiler.heatRateByThrottle[train.throttle] + leg.hazardProfile.ambientHeat;
    const nextHeat = clamp(train.boilerHeat + heatRate * dt, 0, tuning.boiler.maxHeat);

    // 4. Overheat furnace fire & meltdown grace checks
    let overheatFireAt = train.overheatFireAt;
    let meltdownAt = train.meltdownAt;
    const furnaceWorld = getStationWorldPos(tuning, nextTrainY, 'furnace');
    const emitEvent = (payload: FeedbackEventPayload) => events.feedback.emit(payload);

    if (nextHeat >= tuning.boiler.overheatThreshold) {
      if (overheatFireAt === null) {
        overheatFireAt = Clock.deadline(time, makeDuration(tuning.boiler.overheatFireIntervalSec));
        emitEvent({ kind: 'overheat_warn', x: furnaceWorld.x, y: furnaceWorld.y });
      } else if (Clock.reached(time, overheatFireAt)) {
        const activeCrisisCount = queries.crises.count();
        if (activeCrisisCount < tuning.crew.maxActiveCrises) {
          const rand = Random.draw(resources.rng);
          const boilerCar = tuning.trainLayout.cars[2];
          const fireX = clamp(
            tuning.trainLayout.stations.furnace.x + rand.range(-24, 38),
            boilerCar.minX + 14,
            boilerCar.maxX - 14,
          );
          const fireY = rand.range(-16, 16);
          commands.spawnIn(
            LegEntities,
            buildCrisisSpawnDraft(tuning, nextTrainY, time, 'fire', 2, fireX, fireY),
          );
          const fireWorld = getTrainLocalToWorld(tuning, nextTrainY, fireX, fireY);
          emitEvent({ kind: 'fire_ignited', x: fireWorld.x, y: fireWorld.y, carIndex: 2 });
        }
        emitEvent({ kind: 'overheat_warn', x: furnaceWorld.x, y: furnaceWorld.y });
        overheatFireAt = Clock.deadline(time, makeDuration(tuning.boiler.overheatFireIntervalSec));
      }
    } else {
      overheatFireAt = null;
    }

    if (nextHeat >= tuning.boiler.maxHeat) {
      if (meltdownAt === null) {
        meltdownAt = Clock.deadline(time, makeDuration(tuning.boiler.meltdownGraceSec));
        emitEvent({ kind: 'overheat_warn', x: furnaceWorld.x, y: furnaceWorld.y });
      } else if (Clock.reached(time, meltdownAt)) {
        resources.train.set({
          ...train,
          distanceMeters: nextDistance,
          trainY: nextTrainY,
          speedWorldPerSec: 0,
          steamPressure: nextSteam,
          boilerHeat: nextHeat,
          overheatFireAt,
          meltdownAt,
        });
        resources.occupancy.set(createEmptyOccupancy());
        commands.despawnScope(LegEntities);
        ignoreTransitionResult(
          nextMachines.flow.transition({ from: 'Running', to: 'Wrecked', data: { cause: 'meltdown' } }),
        );
        emitEvent({ kind: 'train_wrecked', cause: 'meltdown' });
        return;
      }
    } else {
      meltdownAt = null;
    }

    // 5. Leg arrival check
    if (nextDistance >= train.targetDistanceMeters) {
      const destTownId = leg.toTownId;
      const nextProsperity = {
        ...campaign.townProsperity,
        [destTownId]: Math.min(
          tuning.campaign.maxProsperity,
          campaign.townProsperity[destTownId] + 1,
        ),
      };
      const nextOutgoing = findOutgoingLegs(frontier, destTownId);
      const nextSelectedLegId = nextOutgoing[0]?.id ?? leg.id;

      resources.campaign.set({
        ...campaign,
        currentTownId: destTownId,
        selectedLegId: nextSelectedLegId,
        scrap: campaign.scrap + leg.rewardScrap,
        fuel: Math.min(tuning.campaign.maxFuel, campaign.fuel + leg.rewardFuel),
        townProsperity: nextProsperity,
        legsCompleted: campaign.legsCompleted + 1,
        totalRaidersDestroyed: campaign.totalRaidersDestroyed + train.legRaidersDestroyed,
        totalSalvageSnagged: campaign.totalSalvageSnagged + train.legSalvageSnagged,
        frontierConnected: isFrontierConnected(nextProsperity),
        lastArrivalTownId: destTownId,
        lastRewardScrap: leg.rewardScrap,
        lastRewardFuel: leg.rewardFuel,
      });

      resources.train.set({
        ...train,
        distanceMeters: train.targetDistanceMeters,
        trainY: nextTrainY,
        speedWorldPerSec: 0,
        steamPressure: nextSteam,
        boilerHeat: nextHeat,
        overheatFireAt: null,
        meltdownAt: null,
      });
      resources.occupancy.set(createEmptyOccupancy());
      commands.despawnScope(LegEntities);

      ignoreTransitionResult(nextMachines.flow.transition({ from: 'Running', to: 'Workshop' }));
      emitEvent({
        kind: 'leg_complete',
        toTownId: destTownId,
        rewardScrap: leg.rewardScrap,
        rewardFuel: leg.rewardFuel,
      });
      emitEvent({ kind: 'autosave_ready' });
      return;
    }

    resources.train.set({
      ...train,
      distanceMeters: nextDistance,
      trainY: nextTrainY,
      speedWorldPerSec,
      steamPressure: nextSteam,
      boilerHeat: nextHeat,
      overheatFireAt,
      meltdownAt,
    });
  },
);
