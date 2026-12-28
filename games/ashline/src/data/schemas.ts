import { z } from 'zod';

export const TOWN_IDS = [
  'cinderpost',
  'rustwater',
  'slagworks',
  'brimstone',
  'ironspire',
] as const;

export const townIdSchema = z.enum(TOWN_IDS);
export type TownId = z.infer<typeof townIdSchema>;

export const STATION_IDS = [
  'coal_hopper',
  'extinguisher_rack',
  'wrench_bench',
  'turret',
  'harpoon',
  'furnace',
  'vent_valve',
  'helm',
] as const;

export const stationIdSchema = z.enum(STATION_IDS);
export type StationId = z.infer<typeof stationIdSchema>;

export const CREW_ROLES = ['conductor', 'stoker', 'gunner', 'fixer'] as const;
export const crewRoleSchema = z.enum(CREW_ROLES);
export type CrewRole = z.infer<typeof crewRoleSchema>;

export const CARRY_ITEMS = ['none', 'coal', 'extinguisher', 'wrench'] as const;
export const carryItemSchema = z.enum(CARRY_ITEMS);
export type CarryItem = z.infer<typeof carryItemSchema>;

export const TRACK_ENTITY_KINDS = [
  'rockfall',
  'broken_rail',
  'salvage_crate',
  'derelict_wreck',
] as const;
export const trackEntityKindSchema = z.enum(TRACK_ENTITY_KINDS);
export type TrackEntityKind = z.infer<typeof trackEntityKindSchema>;

export const RAIDER_KINDS = ['skiff', 'gun_truck'] as const;
export const raiderKindSchema = z.enum(RAIDER_KINDS);
export type RaiderKind = z.infer<typeof raiderKindSchema>;

export const PROJECTILE_KINDS = ['cannon_shell', 'raider_bolt', 'raider_shell'] as const;
export const projectileKindSchema = z.enum(PROJECTILE_KINDS);
export type ProjectileKind = z.infer<typeof projectileKindSchema>;

export const CRISIS_KINDS = ['fire', 'breach'] as const;
export const crisisKindSchema = z.enum(CRISIS_KINDS);
export type CrisisKind = z.infer<typeof crisisKindSchema>;

export const WRECK_CAUSES = ['hull_zero', 'meltdown'] as const;
export const wreckCauseSchema = z.enum(WRECK_CAUSES);
export type WreckCause = z.infer<typeof wreckCauseSchema>;

export const UPGRADE_KEYS = ['boiler', 'turret', 'armor', 'harpoon'] as const;
export const upgradeKeySchema = z.enum(UPGRADE_KEYS);
export type UpgradeKey = z.infer<typeof upgradeKeySchema>;

export const LANE_INDICES = [0, 1, 2] as const;
export const laneIndexSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
export type LaneIndex = z.infer<typeof laneIndexSchema>;

export const THROTTLE_NOTCHES = [0, 1, 2, 3] as const;
export const throttleNotchSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
export type ThrottleNotch = z.infer<typeof throttleNotchSchema>;

export const carIndexSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type CarIndex = z.infer<typeof carIndexSchema>;

export const crewSlotSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type CrewSlot = z.infer<typeof crewSlotSchema>;

export const flankSchema = z.enum(['top', 'bottom']);
export type Flank = z.infer<typeof flankSchema>;

export const contextPromptCodeSchema = z.enum([
  'none',
  'downed',
  'operating_helm',
  'operating_turret',
  'operating_harpoon',
  'operating_vent',
  'operating_furnace',
  'revive_ally',
  'extinguish_fire',
  'patch_breach',
  'pickup_coal',
  'pickup_extinguisher',
  'pickup_wrench',
  'feed_furnace',
  'need_coal_for_furnace',
  'enter_helm',
  'enter_turret',
  'enter_harpoon',
  'enter_vent',
]);
export type ContextPromptCode = z.infer<typeof contextPromptCodeSchema>;

const carLayoutSchema = z.object({
  index: carIndexSchema,
  id: z.enum(['cargo', 'weapons', 'boiler', 'cab']),
  label: z.string(),
  minX: z.number(),
  maxX: z.number(),
});

const stationLayoutSchema = z.object({
  carIndex: carIndexSchema,
  x: z.number(),
  y: z.number(),
  radius: z.number().positive(),
});

export const tuningSchema = z.object({
  world: z.object({
    logicalWidth: z.number().positive(),
    logicalHeight: z.number().positive(),
    laneYs: z.tuple([z.number(), z.number(), z.number()]),
    trainCenterX: z.number(),
    spawnAheadX: z.number(),
    despawnBehindX: z.number(),
    raiderMinX: z.number(),
    raiderMaxX: z.number(),
    raiderTopFlankY: z.number(),
    raiderBottomFlankY: z.number(),
    metersPerWorldUnit: z.number().positive(),
    trainHitMinX: z.number(),
    trainHitMaxX: z.number(),
    trainHitHalfY: z.number().positive(),
  }),
  trainLayout: z.object({
    carHeight: z.number().positive(),
    interiorHalfY: z.number().positive(),
    gangwayHalfY: z.number().positive(),
    cars: z.tuple([carLayoutSchema, carLayoutSchema, carLayoutSchema, carLayoutSchema]),
    stations: z.object({
      coal_hopper: stationLayoutSchema,
      extinguisher_rack: stationLayoutSchema,
      wrench_bench: stationLayoutSchema,
      turret: stationLayoutSchema,
      harpoon: stationLayoutSchema,
      furnace: stationLayoutSchema,
      vent_valve: stationLayoutSchema,
      helm: stationLayoutSchema,
    }),
  }),
  propulsion: z.object({
    baseSpeedWorldPerSec: z.number().positive(),
    throttleMultipliers: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    zeroFuelSpeedFloor: z.number().min(0).max(1),
    minSteamSpeedFactor: z.number().min(0).max(1),
    laneSwitchCooldownSec: z.number().positive(),
    laneSlideSpeedWorldPerSec: z.number().positive(),
  }),
  boiler: z.object({
    startSteam: z.number().min(0),
    baseMaxSteam: z.number().positive(),
    steamCapPerBoilerLevel: z.number().min(0),
    startHeat: z.number().min(0),
    maxHeat: z.number().positive(),
    steamDrainByThrottle: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    heatRateByThrottle: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    coalSteamGain: z.number().positive(),
    coalSteamBonusPerLevel: z.number().min(0),
    coalHeatGain: z.number().min(0),
    coalHeatReductionPerLevel: z.number().min(0),
    ventHeatPerSec: z.number().positive(),
    ventSteamCostPerSec: z.number().min(0),
    overheatThreshold: z.number().min(0).max(100),
    overheatFireIntervalSec: z.number().positive(),
    meltdownGraceSec: z.number().positive(),
  }),
  hull: z.object({
    baseMaxHull: z.number().positive(),
    hullPerArmorLevel: z.number().min(0),
    breachChanceReductionPerArmorLevel: z.number().min(0).max(1),
    rockfallDamage: z.number().positive(),
    brokenRailDamage: z.number().positive(),
    fireHullDps: z.number().min(0),
    breachHullDps: z.number().min(0),
    breachStationSlowFactor: z.number().min(0.1).max(1),
    breachPatchHullRestore: z.number().min(0),
  }),
  crew: z.object({
    playerSpeed: z.number().positive(),
    botSpeed: z.number().positive(),
    crewMaxHp: z.number().positive(),
    fireCrewDps: z.number().min(0),
    raiderBlastCrewDamage: z.number().min(0),
    extinguishRateTool: z.number().positive(),
    extinguishRateBare: z.number().positive(),
    repairRateTool: z.number().positive(),
    repairRateBare: z.number().positive(),
    reviveRate: z.number().positive(),
    reviveRestoreHpRatio: z.number().min(0.1).max(1),
    crisisInteractRadius: z.number().positive(),
    reviveRadius: z.number().positive(),
    fireSpreadSec: z.number().positive(),
    maxActiveCrises: z.int().min(1),
    botOrderDurationSec: z.number().positive(),
    botStokerTargetSteam: z.number().min(0),
    botStokerVentHeat: z.number().min(0).max(100),
    botStokerVentStopHeat: z.number().min(0).max(100),
    botGunnerFireRateScale: z.number().min(0.1).max(2),
    botHelmDodgeAheadWorld: z.number().positive(),
    walkAnimRate: z.number().positive(),
  }),
  weapons: z.object({
    turretRange: z.number().positive(),
    turretDamageBase: z.number().positive(),
    turretDamagePerLevel: z.number().min(0),
    turretCooldownBaseSec: z.number().positive(),
    turretCooldownReductionPerLevel: z.number().min(0),
    turretSteamCost: z.number().min(0),
    turretShellSpeed: z.number().positive(),
    turretShellRadius: z.number().positive(),
    turretShellLifeSec: z.number().positive(),
    turretAimRateRadPerSec: z.number().positive(),
    harpoonRangeBase: z.number().positive(),
    harpoonRangePerLevel: z.number().min(0),
    harpoonCooldownSec: z.number().positive(),
    harpoonSteamCost: z.number().min(0),
    harpoonReelDurationBaseSec: z.number().positive(),
    harpoonReelReductionPerLevel: z.number().min(0),
    harpoonScrapBonusPerLevel: z.number().min(0),
    harpoonAimRateRadPerSec: z.number().positive(),
  }),
  enemiesAndLoot: z.object({
    initialHazardDelaySec: z.number().positive(),
    initialSalvageDelaySec: z.number().positive(),
    initialRaiderDelaySec: z.number().positive(),
    maxActiveRaiders: z.int().min(1),
    maxActiveTrackEntities: z.int().min(1),
    rockfallHp: z.number().positive(),
    rockfallRadius: z.number().positive(),
    brokenRailRadius: z.number().positive(),
    salvageCrateScrap: z.int().min(0),
    salvageCrateFuel: z.int().min(0),
    salvageCrateRadius: z.number().positive(),
    derelictWreckScrap: z.int().min(0),
    derelictWreckFuel: z.int().min(0),
    derelictWreckRadius: z.number().positive(),
    skiffHp: z.number().positive(),
    skiffSpeed: z.number().positive(),
    skiffRadius: z.number().positive(),
    skiffFireCooldownSec: z.number().positive(),
    skiffDamage: z.number().positive(),
    skiffFireChance: z.number().min(0).max(1),
    skiffScrapBounty: z.int().min(0),
    gunTruckHp: z.number().positive(),
    gunTruckSpeed: z.number().positive(),
    gunTruckRadius: z.number().positive(),
    gunTruckFireCooldownSec: z.number().positive(),
    gunTruckDamage: z.number().positive(),
    gunTruckBreachChance: z.number().min(0).max(1),
    gunTruckScrapBounty: z.int().min(0),
    raiderWindupSec: z.number().positive(),
    raiderProjectileSpeed: z.number().positive(),
    raiderProjectileRadius: z.number().positive(),
    raiderProjectileLifeSec: z.number().positive(),
  }),
  campaign: z.object({
    startTownId: townIdSchema,
    startScrap: z.int().min(0),
    startFuel: z.int().min(0),
    maxFuel: z.int().min(1),
    maxUpgradeLevel: z.int().min(1),
    maxProsperity: z.int().min(1),
    repairHullCost: z.int().min(0),
    repairHullAmount: z.number().positive(),
    buyFuelCost: z.int().min(0),
    buyFuelAmount: z.int().min(1),
    prosperityDiscountPerTier: z.number().min(0).max(0.5),
    upgradeCosts: z.object({
      boiler: z.tuple([z.int().min(0), z.int().min(0), z.int().min(0)]),
      turret: z.tuple([z.int().min(0), z.int().min(0), z.int().min(0)]),
      armor: z.tuple([z.int().min(0), z.int().min(0), z.int().min(0)]),
      harpoon: z.tuple([z.int().min(0), z.int().min(0), z.int().min(0)]),
    }),
  }),
  juice: z.object({
    hitFlashSec: z.number().positive(),
    minorTrauma: z.number().min(0).max(1),
    majorTrauma: z.number().min(0).max(1),
    traumaDecayPerSec: z.number().positive(),
    maxShakePx: z.number().min(0),
    hitStopFramesMajor: z.int().min(0),
    calloutRisePx: z.number().min(0),
    calloutDurationSec: z.number().positive(),
  }),
});

export type TuningData = z.infer<typeof tuningSchema>;

export const townDataSchema = z.object({
  id: townIdSchema,
  name: z.string().min(1),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  startProsperity: z.int().min(0).max(3),
  tagline: z.string().min(1),
});
export type TownData = z.infer<typeof townDataSchema>;

export const hazardProfileSchema = z.object({
  hazardIntervalSec: z.number().positive(),
  brokenRailRatio: z.number().min(0).max(1),
  salvageIntervalSec: z.number().positive(),
  wreckRatio: z.number().min(0).max(1),
  raiderIntervalSec: z.number().positive(),
  gunTruckRatio: z.number().min(0).max(1),
  ambientHeat: z.number().min(0),
});
export type HazardProfileData = z.infer<typeof hazardProfileSchema>;

export const routeLegDataSchema = z.object({
  id: z.string().min(1),
  fromTownId: townIdSchema,
  toTownId: townIdSchema,
  contractName: z.string().min(1),
  distanceMeters: z.number().positive(),
  difficulty: z.int().min(1).max(3),
  rewardScrap: z.int().min(0),
  rewardFuel: z.int().min(0),
  hazardProfile: hazardProfileSchema,
});
export type RouteLegData = z.infer<typeof routeLegDataSchema>;

export const frontierCatalogSchema = z.object({
  towns: z.array(townDataSchema).min(2),
  legs: z.array(routeLegDataSchema).min(1),
});
export type FrontierCatalogData = z.infer<typeof frontierCatalogSchema>;
