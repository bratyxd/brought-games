import { Clock, type Query, type Result } from 'brought/core';
import type {
  CarIndex,
  FrontierCatalogData,
  LaneIndex,
  RouteLegData,
  StationId,
  TownData,
  TownId,
  TuningData,
  UpgradeKey,
} from '../data/schemas.ts';

export type TuningView = Query.ReadonlyValue<TuningData>;
export type FrontierView = Query.ReadonlyValue<FrontierCatalogData>;
export type TownView = Query.ReadonlyValue<TownData>;
export type RouteLegView = Query.ReadonlyValue<RouteLegData>;
import {
  STEP,
  type CampaignStateData,
  type PointerAimState,
  type StationOccupancyData,
  type TownProsperityMap,
  type TrainStateData,
  type UpgradesState,
} from './schema.ts';

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.sqrt(distSq(ax, ay, bx, by));
}

export function makeDuration(seconds: number): Clock.Duration<60> {
  const parsed = Clock.durationRaw(STEP, seconds);
  if (parsed.ok) {
    return parsed.value;
  }
  return Clock.durationOfSteps(STEP, 1);
}

export function ignoreTransitionResult(result: Result.Result<void, unknown>): void {
  if (!result.ok) {
    return;
  }
}

export function getMaxHull(tuning: TuningView, upgrades: UpgradesState): number {
  return tuning.hull.baseMaxHull + (upgrades.armor - 1) * tuning.hull.hullPerArmorLevel;
}

export function getMaxSteam(tuning: TuningView, upgrades: UpgradesState): number {
  return tuning.boiler.baseMaxSteam + (upgrades.boiler - 1) * tuning.boiler.steamCapPerBoilerLevel;
}

export function getTurretDamage(tuning: TuningView, upgrades: UpgradesState): number {
  return tuning.weapons.turretDamageBase + (upgrades.turret - 1) * tuning.weapons.turretDamagePerLevel;
}

export function getTurretCooldownSec(tuning: TuningView, upgrades: UpgradesState): number {
  return Math.max(
    0.16,
    tuning.weapons.turretCooldownBaseSec -
      (upgrades.turret - 1) * tuning.weapons.turretCooldownReductionPerLevel,
  );
}

export function getHarpoonRange(tuning: TuningView, upgrades: UpgradesState): number {
  return tuning.weapons.harpoonRangeBase + (upgrades.harpoon - 1) * tuning.weapons.harpoonRangePerLevel;
}

export function getHarpoonReelSec(tuning: TuningView, upgrades: UpgradesState): number {
  return Math.max(
    0.35,
    tuning.weapons.harpoonReelDurationBaseSec -
      (upgrades.harpoon - 1) * tuning.weapons.harpoonReelReductionPerLevel,
  );
}

export function getHarpoonScrapMultiplier(tuning: TuningView, upgrades: UpgradesState): number {
  return 1 + (upgrades.harpoon - 1) * tuning.weapons.harpoonScrapBonusPerLevel;
}

export function getDiscountedCost(
  baseCost: number,
  prosperity: number,
  tuning: TuningView,
): number {
  const discount = clamp(prosperity * tuning.campaign.prosperityDiscountPerTier, 0, 0.5);
  return Math.max(1, Math.round(baseCost * (1 - discount)));
}

export function getUpgradeBaseCost(
  upgrade: UpgradeKey,
  currentLevel: number,
  tuning: TuningView,
): number | null {
  if (currentLevel >= tuning.campaign.maxUpgradeLevel) {
    return null;
  }
  const idx = currentLevel - 1;
  const costs = tuning.campaign.upgradeCosts[upgrade];
  return costs[idx] ?? null;
}

export function findTownById(frontier: FrontierView, townId: TownId): TownView {
  const found = frontier.towns.find((t) => t.id === townId);
  return found ?? frontier.towns[0]!;
}

export function findOutgoingLegs(
  frontier: FrontierView,
  townId: TownId,
): readonly RouteLegView[] {
  return frontier.legs.filter((leg) => leg.fromTownId === townId);
}

export function findLegById(frontier: FrontierView, legId: string): RouteLegView {
  const found = frontier.legs.find((leg) => leg.id === legId);
  return found ?? frontier.legs[0]!;
}

export function createInitialProsperity(frontier: FrontierView): TownProsperityMap {
  const byId = (id: TownId): number =>
    frontier.towns.find((t) => t.id === id)?.startProsperity ?? 0;
  return {
    cinderpost: byId('cinderpost'),
    rustwater: byId('rustwater'),
    slagworks: byId('slagworks'),
    brimstone: byId('brimstone'),
    ironspire: byId('ironspire'),
  };
}

export function isFrontierConnected(prosperity: TownProsperityMap): boolean {
  return (
    prosperity.rustwater >= 1 &&
    prosperity.slagworks >= 1 &&
    prosperity.brimstone >= 1 &&
    prosperity.ironspire >= 1
  );
}

export function createInitialCampaignState(
  tuning: TuningView,
  frontier: FrontierView,
): CampaignStateData {
  const startTownId = tuning.campaign.startTownId;
  const outgoing = findOutgoingLegs(frontier, startTownId);
  const selectedLegId = outgoing[0]?.id ?? frontier.legs[0]!.id;
  const upgrades: UpgradesState = {
    boiler: 1,
    turret: 1,
    armor: 1,
    harpoon: 1,
  };
  const maxHull = getMaxHull(tuning, upgrades);
  const townProsperity = createInitialProsperity(frontier);
  return {
    currentTownId: startTownId,
    selectedLegId,
    scrap: tuning.campaign.startScrap,
    fuel: tuning.campaign.startFuel,
    hull: maxHull,
    maxHull,
    upgrades,
    townProsperity,
    legsCompleted: 0,
    totalRaidersDestroyed: 0,
    totalSalvageSnagged: 0,
    frontierConnected: isFrontierConnected(townProsperity),
    legStartScrap: tuning.campaign.startScrap,
    legStartFuel: tuning.campaign.startFuel,
    legStartHull: maxHull,
    lastArrivalTownId: null,
    lastRewardScrap: 0,
    lastRewardFuel: 0,
  };
}

export function createInitialTrainState(
  tuning: TuningView,
  frontier: FrontierView,
  legId: string,
  upgrades: UpgradesState,
  time: Clock.Time<60>,
): TrainStateData {
  const leg = findLegById(frontier, legId);
  const maxSteam = getMaxSteam(tuning, upgrades);
  const startLane: LaneIndex = 1;
  const startY = tuning.world.laneYs[startLane];
  return {
    activeLegId: leg.id,
    distanceMeters: 0,
    prevDistanceMeters: 0,
    targetDistanceMeters: leg.distanceMeters,
    lane: startLane,
    trainY: startY,
    prevTrainY: startY,
    throttle: 2,
    speedWorldPerSec: 0,
    steamPressure: Math.min(maxSteam, tuning.boiler.startSteam),
    maxSteam,
    boilerHeat: tuning.boiler.startHeat,
    laneSwitchReadyAt: null,
    throttleReadyAt: null,
    overheatFireAt: null,
    meltdownAt: null,
    turretAimAngle: -Math.PI * 0.5,
    turretReadyAt: null,
    harpoonAimAngle: Math.PI * 0.5,
    harpoonReadyAt: null,
    harpoonState: { active: false },
    nextHazardAt: Clock.deadline(time, makeDuration(tuning.enemiesAndLoot.initialHazardDelaySec)),
    nextSalvageAt: Clock.deadline(time, makeDuration(tuning.enemiesAndLoot.initialSalvageDelaySec)),
    nextRaiderAt: Clock.deadline(time, makeDuration(tuning.enemiesAndLoot.initialRaiderDelaySec)),
    legRaidersDestroyed: 0,
    legSalvageSnagged: 0,
    legScrapEarned: 0,
    ventingActive: false,
  };
}

export function createEmptyOccupancy(): StationOccupancyData {
  return {
    coal_hopper: null,
    extinguisher_rack: null,
    wrench_bench: null,
    turret: null,
    harpoon: null,
    furnace: null,
    vent_valve: null,
    helm: null,
  };
}

export function createIdlePointerAim(): PointerAimState {
  return {
    worldX: 0,
    worldY: 0,
    active: false,
    fireHeld: false,
    firePressed: false,
  };
}

export function clearEntityFromOccupancy(
  occupancy: StationOccupancyData,
  entityId: number,
): StationOccupancyData {
  return {
    coal_hopper: occupancy.coal_hopper === entityId ? null : occupancy.coal_hopper,
    extinguisher_rack: occupancy.extinguisher_rack === entityId ? null : occupancy.extinguisher_rack,
    wrench_bench: occupancy.wrench_bench === entityId ? null : occupancy.wrench_bench,
    turret: occupancy.turret === entityId ? null : occupancy.turret,
    harpoon: occupancy.harpoon === entityId ? null : occupancy.harpoon,
    furnace: occupancy.furnace === entityId ? null : occupancy.furnace,
    vent_valve: occupancy.vent_valve === entityId ? null : occupancy.vent_valve,
    helm: occupancy.helm === entityId ? null : occupancy.helm,
  };
}

export function setStationOwner(
  occupancy: StationOccupancyData,
  station: StationId,
  entityId: number | null,
): StationOccupancyData {
  const cleared = entityId !== null ? clearEntityFromOccupancy(occupancy, entityId) : occupancy;
  return {
    ...cleared,
    [station]: entityId,
  };
}

export function findOccupiedStation(
  occupancy: StationOccupancyData,
  entityId: number,
): StationId | null {
  if (occupancy.helm === entityId) return 'helm';
  if (occupancy.furnace === entityId) return 'furnace';
  if (occupancy.vent_valve === entityId) return 'vent_valve';
  if (occupancy.turret === entityId) return 'turret';
  if (occupancy.harpoon === entityId) return 'harpoon';
  if (occupancy.coal_hopper === entityId) return 'coal_hopper';
  if (occupancy.extinguisher_rack === entityId) return 'extinguisher_rack';
  if (occupancy.wrench_bench === entityId) return 'wrench_bench';
  return null;
}

export function getCarIndexForLocalX(tuning: TuningView, localX: number): CarIndex {
  const cars = tuning.trainLayout.cars;
  if (localX <= cars[0].maxX + 8) return 0;
  if (localX <= cars[1].maxX + 8) return 1;
  if (localX <= cars[2].maxX + 8) return 2;
  return 3;
}

export function isInsideCarInteriorX(tuning: TuningView, x: number): boolean {
  for (const car of tuning.trainLayout.cars) {
    if (x >= car.minX && x <= car.maxX) {
      return true;
    }
  }
  return false;
}

/**
 * Clamps a crew member's train-local `(x, y)` inside the 4 cars and 3 passable gangways.
 * When crossing between cars, the gangway narrows vertically to `[-gangwayHalfY, +gangwayHalfY]`.
 */
export function clampToTrainInterior(
  tuning: TuningView,
  x: number,
  y: number,
): { readonly x: number; readonly y: number } {
  const cars = tuning.trainLayout.cars;
  const minX = cars[0].minX;
  const maxX = cars[3].maxX;
  const cx = clamp(x, minX, maxX);
  const insideCar = isInsideCarInteriorX(tuning, cx);
  const halfY = insideCar ? tuning.trainLayout.interiorHalfY : tuning.trainLayout.gangwayHalfY;
  const cy = clamp(y, -halfY, halfY);
  return { x: cx, y: cy };
}

/**
 * Deterministic multi-car movement helper: routes smoothly through gangway y=0
 * whenever target lies in a different car, then moves straight to `(targetX, targetY)`.
 */
export function stepTowardTrainPoint(
  tuning: TuningView,
  curX: number,
  curY: number,
  targetX: number,
  targetY: number,
  maxStep: number,
): { readonly x: number; readonly y: number; readonly arrived: boolean; readonly dx: number; readonly dy: number } {
  const curCar = getCarIndexForLocalX(tuning, curX);
  const tgtCar = getCarIndexForLocalX(tuning, targetX);
  let wpX = targetX;
  let wpY = targetY;

  if (curCar !== tgtCar) {
    const gangwayHalf = tuning.trainLayout.gangwayHalfY - 2;
    if (Math.abs(curY) > gangwayHalf) {
      const car = tuning.trainLayout.cars[curCar];
      const doorX = tgtCar > curCar ? car.maxX - 4 : car.minX + 4;
      wpX = doorX;
      wpY = 0;
    } else {
      wpX = targetX;
      wpY = 0;
    }
  }

  const vx = wpX - curX;
  const vy = wpY - curY;
  const d = Math.sqrt(vx * vx + vy * vy);
  if (d <= 0.001) {
    const finalDist = dist(curX, curY, targetX, targetY);
    return { x: curX, y: curY, arrived: finalDist <= 4, dx: 0, dy: 0 };
  }

  const move = Math.min(maxStep, d);
  const nx = curX + (vx / d) * move;
  const ny = curY + (vy / d) * move;
  const clamped = clampToTrainInterior(tuning, nx, ny);
  const arrived = dist(clamped.x, clamped.y, targetX, targetY) <= 5;
  return {
    x: clamped.x,
    y: clamped.y,
    arrived,
    dx: clamped.x - curX,
    dy: clamped.y - curY,
  };
}

export function getStationWorldPos(
  tuning: TuningView,
  trainY: number,
  station: StationId,
): { readonly x: number; readonly y: number } {
  const st = tuning.trainLayout.stations[station];
  return {
    x: tuning.world.trainCenterX + st.x,
    y: trainY + st.y,
  };
}

export function getTrainLocalToWorld(
  tuning: TuningView,
  trainY: number,
  localX: number,
  localY: number,
): { readonly x: number; readonly y: number } {
  return {
    x: tuning.world.trainCenterX + localX,
    y: trainY + localY,
  };
}
