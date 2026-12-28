import {
  Clock,
  Condition,
  Descriptor,
  EntityScope,
  Machine,
  Random,
  Schema,
  type AudioService,
  createTransform2DFragment,
  deadlineSchema,
  type InputCapture,
} from 'brought/core';
import { z } from 'zod';
import {
  carIndexSchema,
  carryItemSchema,
  crewRoleSchema,
  crewSlotSchema,
  crisisKindSchema,
  flankSchema,
  frontierCatalogSchema,
  laneIndexSchema,
  projectileKindSchema,
  raiderKindSchema,
  stationIdSchema,
  throttleNotchSchema,
  townIdSchema,
  trackEntityKindSchema,
  tuningSchema,
  wreckCauseSchema,
  type CarIndex,
  type CrewRole,
  type LaneIndex,
  type RaiderKind,
  type StationId,
  type TownId,
  type UpgradeKey,
  type WreckCause,
} from '../data/schemas.ts';
import type { makeControls } from './controls.ts';

export const STEP = Clock.hz(60);

export const Root = Schema.defineRoot('Ashline');

export const Transform2D = createTransform2DFragment('Ashline');

// ── Saved & Transient Resources ─────────────────────────────────────────

export const Time = Clock.resource('Ashline/Time', STEP);
export const Rng = Descriptor.ConstructedResource(Random.codec)('Ashline/Rng');
export const Tuning = Descriptor.ConstructedResource(tuningSchema)('Ashline/Tuning');
export const Frontier = Descriptor.ConstructedResource(frontierCatalogSchema)('Ashline/Frontier');

export const townProsperitySchema = z.object({
  cinderpost: z.int().min(0).max(3),
  rustwater: z.int().min(0).max(3),
  slagworks: z.int().min(0).max(3),
  brimstone: z.int().min(0).max(3),
  ironspire: z.int().min(0).max(3),
});
export type TownProsperityMap = z.infer<typeof townProsperitySchema>;

export const upgradesSchema = z.object({
  boiler: z.int().min(1).max(4),
  turret: z.int().min(1).max(4),
  armor: z.int().min(1).max(4),
  harpoon: z.int().min(1).max(4),
});
export type UpgradesState = z.infer<typeof upgradesSchema>;

export const campaignStateSchema = z.object({
  currentTownId: townIdSchema,
  selectedLegId: z.string().min(1),
  scrap: z.int().min(0),
  fuel: z.int().min(0),
  hull: z.number().min(0),
  maxHull: z.number().positive(),
  upgrades: upgradesSchema,
  townProsperity: townProsperitySchema,
  legsCompleted: z.int().min(0),
  totalRaidersDestroyed: z.int().min(0),
  totalSalvageSnagged: z.int().min(0),
  frontierConnected: z.boolean(),
  legStartScrap: z.int().min(0),
  legStartFuel: z.int().min(0),
  legStartHull: z.number().min(0),
  lastArrivalTownId: townIdSchema.nullable(),
  lastRewardScrap: z.int().min(0),
  lastRewardFuel: z.int().min(0),
});
export type CampaignStateData = z.infer<typeof campaignStateSchema>;

export const CampaignState = Descriptor.ConstructedResource(campaignStateSchema)(
  'Ashline/CampaignState',
);

export const harpoonStateSchema = z.discriminatedUnion('active', [
  z.object({ active: z.literal(false) }),
  z.object({
    active: z.literal(true),
    targetEntityId: z.int().min(1),
    startX: z.number(),
    startY: z.number(),
    targetX: z.number(),
    targetY: z.number(),
    reelCompleteAt: deadlineSchema(STEP),
    reelDurationSteps: z.int().min(1),
    scrapValue: z.int().min(0),
    fuelValue: z.int().min(0),
  }),
]);
export type HarpoonState = z.infer<typeof harpoonStateSchema>;

export const trainStateSchema = z.object({
  activeLegId: z.string().min(1),
  distanceMeters: z.number().min(0),
  prevDistanceMeters: z.number().min(0),
  targetDistanceMeters: z.number().positive(),
  lane: laneIndexSchema,
  trainY: z.number(),
  prevTrainY: z.number(),
  throttle: throttleNotchSchema,
  speedWorldPerSec: z.number().min(0),
  steamPressure: z.number().min(0),
  maxSteam: z.number().positive(),
  boilerHeat: z.number().min(0).max(100),
  laneSwitchReadyAt: deadlineSchema(STEP).nullable(),
  throttleReadyAt: deadlineSchema(STEP).nullable(),
  overheatFireAt: deadlineSchema(STEP).nullable(),
  meltdownAt: deadlineSchema(STEP).nullable(),
  turretAimAngle: z.number(),
  turretReadyAt: deadlineSchema(STEP).nullable(),
  harpoonAimAngle: z.number(),
  harpoonReadyAt: deadlineSchema(STEP).nullable(),
  harpoonState: harpoonStateSchema,
  nextHazardAt: deadlineSchema(STEP).nullable(),
  nextSalvageAt: deadlineSchema(STEP).nullable(),
  nextRaiderAt: deadlineSchema(STEP).nullable(),
  legRaidersDestroyed: z.int().min(0),
  legSalvageSnagged: z.int().min(0),
  legScrapEarned: z.int().min(0),
  ventingActive: z.boolean(),
});
export type TrainStateData = z.infer<typeof trainStateSchema>;

export const TrainState = Descriptor.ConstructedResource(trainStateSchema)('Ashline/TrainState');

export const stationOccupancySchema = z.object({
  coal_hopper: z.int().min(1).nullable(),
  extinguisher_rack: z.int().min(1).nullable(),
  wrench_bench: z.int().min(1).nullable(),
  turret: z.int().min(1).nullable(),
  harpoon: z.int().min(1).nullable(),
  furnace: z.int().min(1).nullable(),
  vent_valve: z.int().min(1).nullable(),
  helm: z.int().min(1).nullable(),
});
export type StationOccupancyData = z.infer<typeof stationOccupancySchema>;

export const StationOccupancy = Descriptor.ConstructedResource(stationOccupancySchema)(
  'Ashline/StationOccupancy',
);

export const settingsSchema = z.object({
  muted: z.boolean(),
  reducedMotion: z.boolean(),
});
export type SettingsData = z.infer<typeof settingsSchema>;

export const Settings = Descriptor.ConstructedResource(settingsSchema)('Ashline/Settings');

export interface PointerAimState {
  readonly worldX: number;
  readonly worldY: number;
  readonly active: boolean;
  readonly fireHeld: boolean;
  readonly firePressed: boolean;
}

export const PointerAim = Descriptor.TransientResource<PointerAimState>()('Ashline/PointerAim');

// ── Services & Input Capture ────────────────────────────────────────────

export const ControlsInput = Descriptor.Service<
  InputCapture.SourceOf<ReturnType<typeof makeControls>>
>()('Ashline/Controls');

export const Input = Descriptor.TransientResource<
  InputCapture.SnapshotOf<typeof ControlsInput>
>()('Ashline/Input');

export const AudioServiceDesc = Descriptor.Service<AudioService>()('Ashline/Audio');

// ── Events (Host <-> Sim) ───────────────────────────────────────────────

export type UiIntentPayload =
  | { readonly kind: 'new_run' }
  | { readonly kind: 'select_leg'; readonly legId: string }
  | { readonly kind: 'depart_leg' }
  | { readonly kind: 'toggle_pause' }
  | { readonly kind: 'retry_leg' }
  | { readonly kind: 'open_route_map' }
  | { readonly kind: 'return_title' }
  | { readonly kind: 'buy_repair_hull' }
  | { readonly kind: 'buy_fuel' }
  | { readonly kind: 'buy_upgrade'; readonly upgrade: UpgradeKey }
  | { readonly kind: 'toggle_mute' }
  | { readonly kind: 'toggle_reduced_motion' }
  | {
      readonly kind: 'rally_bot';
      readonly botSlot: 0 | 1 | 2 | 3;
      readonly targetKind: 'station' | 'crisis' | 'revive';
      readonly station?: StationId;
      readonly targetEntityId?: number;
    }
  | {
      readonly kind: 'set_pointer_aim';
      readonly worldX: number;
      readonly worldY: number;
      readonly active: boolean;
      readonly fireHeld: boolean;
      readonly firePressed: boolean;
    };

export const UiIntent = Descriptor.Event<UiIntentPayload>()('Ashline/UiIntent');

export type FeedbackEventPayload =
  | { readonly kind: 'rail_switch'; readonly lane: LaneIndex; readonly x: number; readonly y: number }
  | { readonly kind: 'coal_feed'; readonly x: number; readonly y: number; readonly steamGain: number }
  | { readonly kind: 'steam_vent'; readonly x: number; readonly y: number }
  | { readonly kind: 'cannon_fire'; readonly x: number; readonly y: number; readonly angle: number }
  | {
      readonly kind: 'harpoon_fire';
      readonly x: number;
      readonly y: number;
      readonly targetX: number;
      readonly targetY: number;
    }
  | {
      readonly kind: 'harpoon_snag';
      readonly x: number;
      readonly y: number;
      readonly scrap: number;
      readonly fuel: number;
    }
  | { readonly kind: 'raider_hit'; readonly x: number; readonly y: number; readonly damage: number }
  | {
      readonly kind: 'raider_destroyed';
      readonly x: number;
      readonly y: number;
      readonly scrap: number;
      readonly raiderKind: RaiderKind;
    }
  | {
      readonly kind: 'hull_impact';
      readonly x: number;
      readonly y: number;
      readonly carIndex: CarIndex;
      readonly damage: number;
      readonly major: boolean;
    }
  | { readonly kind: 'fire_ignited'; readonly x: number; readonly y: number; readonly carIndex: CarIndex }
  | { readonly kind: 'fire_extinguished'; readonly x: number; readonly y: number }
  | { readonly kind: 'breach_patched'; readonly x: number; readonly y: number }
  | { readonly kind: 'crew_downed'; readonly x: number; readonly y: number; readonly role: CrewRole }
  | { readonly kind: 'crew_revived'; readonly x: number; readonly y: number; readonly role: CrewRole }
  | { readonly kind: 'rally_ping'; readonly x: number; readonly y: number; readonly botSlot: 1 | 2 | 3 }
  | { readonly kind: 'overheat_warn'; readonly x: number; readonly y: number }
  | { readonly kind: 'whistle' }
  | {
      readonly kind: 'leg_complete';
      readonly toTownId: TownId;
      readonly rewardScrap: number;
      readonly rewardFuel: number;
    }
  | { readonly kind: 'train_wrecked'; readonly cause: WreckCause }
  | { readonly kind: 'upgrade_bought'; readonly item: string; readonly cost: number }
  | { readonly kind: 'ui_click' }
  | { readonly kind: 'autosave_ready' };

export const FeedbackEvent = Descriptor.Event<FeedbackEventPayload>()('Ashline/Feedback');

// ── Components & Entity States ──────────────────────────────────────────

export const CrewTag = Descriptor.Tag('Ashline/CrewTag');

export const CrewIdentity = Descriptor.ConstructedComponent(
  z.object({
    slot: crewSlotSchema,
    role: crewRoleSchema,
    isPlayer: z.boolean(),
  }),
)('Ashline/CrewIdentity');

export const CrewLocalPos = Descriptor.ConstructedComponent(
  z.object({
    x: z.number(),
    y: z.number(),
    facingX: z.number(),
    facingY: z.number(),
  }),
)('Ashline/CrewLocalPos');

export const CrewVitals = Descriptor.ConstructedComponent(
  z.object({
    hp: z.number().min(0),
    maxHp: z.number().positive(),
    reviveProgress: z.number().min(0).max(1),
  }),
)('Ashline/CrewVitals');

export const CrewCarry = Descriptor.ConstructedComponent(
  z.object({
    item: carryItemSchema,
  }),
)('Ashline/CrewCarry');

export const CrewState = Descriptor.EntityState(
  'Ashline/CrewState',
  {
    Idle: {},
    Moving: z.object({ targetX: z.number(), targetY: z.number() }),
    Operating: z.object({ station: stationIdSchema }),
    Working: z.object({
      task: z.enum(['extinguish', 'repair', 'revive']),
      targetId: z.int().min(1),
    }),
    Downed: {},
  },
  {
    transitions: {
      Idle: ['Moving', 'Operating', 'Working', 'Downed'],
      Moving: ['Idle', 'Operating', 'Working', 'Downed'],
      Operating: ['Idle', 'Moving', 'Downed'],
      Working: ['Idle', 'Moving', 'Downed'],
      Downed: ['Idle'],
    },
  },
);

export const botOrderSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({
    kind: z.literal('station'),
    station: stationIdSchema,
    expireAt: deadlineSchema(STEP),
  }),
  z.object({
    kind: z.literal('crisis'),
    targetEntityId: z.int().min(1),
    expireAt: deadlineSchema(STEP),
  }),
  z.object({
    kind: z.literal('revive'),
    targetEntityId: z.int().min(1),
    expireAt: deadlineSchema(STEP),
  }),
]);
export type BotOrderData = z.infer<typeof botOrderSchema>;

export const BotOrder = Descriptor.ConstructedComponent(botOrderSchema)('Ashline/BotOrder');

export const CrewRenderable = Descriptor.ConstructedComponent(
  z.object({ role: crewRoleSchema }),
)('Ashline/CrewRenderable');

export const CrewVisual = Descriptor.ConstructedComponent(
  z.object({
    carried: carryItemSchema,
    stateTag: z.enum(['Idle', 'Moving', 'Operating', 'Working', 'Downed']),
    hpRatio: z.number().min(0).max(1),
    flashUntil: deadlineSchema(STEP).nullable(),
    walkPhase: z.number(),
    hasOrder: z.boolean(),
    reviveProgress: z.number().min(0).max(1),
  }),
)('Ashline/CrewVisual');

export const TrackEntityTag = Descriptor.Tag('Ashline/TrackEntityTag');

export const TrackEntityData = Descriptor.ConstructedComponent(
  z.object({
    kind: trackEntityKindSchema,
    lane: laneIndexSchema,
    hp: z.number().min(0),
    maxHp: z.number().positive(),
    radius: z.number().positive(),
    scrapValue: z.int().min(0),
    fuelValue: z.int().min(0),
    harpooned: z.boolean(),
    collided: z.boolean(),
  }),
)('Ashline/TrackEntityData');

export const TrackRenderable = Descriptor.ConstructedComponent(
  z.object({ kind: trackEntityKindSchema }),
)('Ashline/TrackRenderable');

export const TrackVisual = Descriptor.ConstructedComponent(
  z.object({
    hpRatio: z.number().min(0).max(1),
    flashUntil: deadlineSchema(STEP).nullable(),
    harpooned: z.boolean(),
  }),
)('Ashline/TrackVisual');

export const RaiderTag = Descriptor.Tag('Ashline/RaiderTag');

export const RaiderData = Descriptor.ConstructedComponent(
  z.object({
    kind: raiderKindSchema,
    flank: flankSchema,
    desiredX: z.number(),
    hp: z.number().min(0),
    maxHp: z.number().positive(),
    radius: z.number().positive(),
    nextFireAt: deadlineSchema(STEP),
    scrapBounty: z.int().min(0),
  }),
)('Ashline/RaiderData');

export const RaiderState = Descriptor.EntityState(
  'Ashline/RaiderState',
  {
    Approaching: {},
    Flanking: {},
    Firing: z.object({ windupUntil: deadlineSchema(STEP) }),
    Retreating: {},
  },
  {
    transitions: {
      Approaching: ['Flanking'],
      Flanking: ['Firing', 'Retreating'],
      Firing: ['Flanking', 'Retreating'],
      Retreating: [],
    },
  },
);

export const RaiderRenderable = Descriptor.ConstructedComponent(
  z.object({ kind: raiderKindSchema }),
)('Ashline/RaiderRenderable');

export const RaiderVisual = Descriptor.ConstructedComponent(
  z.object({
    hpRatio: z.number().min(0).max(1),
    flashUntil: deadlineSchema(STEP).nullable(),
    aimAngle: z.number(),
  }),
)('Ashline/RaiderVisual');

export const ProjectileTag = Descriptor.Tag('Ashline/ProjectileTag');

export const ProjectileData = Descriptor.ConstructedComponent(
  z.object({
    kind: projectileKindSchema,
    vx: z.number(),
    vy: z.number(),
    damage: z.number().positive(),
    radius: z.number().positive(),
    expireAt: deadlineSchema(STEP),
    targetCarIndex: carIndexSchema,
    fireChance: z.number().min(0).max(1),
    breachChance: z.number().min(0).max(1),
  }),
)('Ashline/ProjectileData');

export const ProjectileRenderable = Descriptor.ConstructedComponent(
  z.object({ kind: projectileKindSchema }),
)('Ashline/ProjectileRenderable');

export const CrisisTag = Descriptor.Tag('Ashline/CrisisTag');

export const CrisisData = Descriptor.ConstructedComponent(
  z.object({
    kind: crisisKindSchema,
    carIndex: carIndexSchema,
    localX: z.number(),
    localY: z.number(),
    progress: z.number().min(0).max(1),
    spreadAt: deadlineSchema(STEP).nullable(),
  }),
)('Ashline/CrisisData');

export const CrisisRenderable = Descriptor.ConstructedComponent(
  z.object({ kind: crisisKindSchema }),
)('Ashline/CrisisRenderable');

export const CrisisVisual = Descriptor.ConstructedComponent(
  z.object({
    progress: z.number().min(0).max(1),
    intensity: z.number().min(0).max(1),
  }),
)('Ashline/CrisisVisual');

// ── Bound Schema, State Machine & Scopes ────────────────────────────────

const schema = Schema.fragment({
  components: {
    Transform2D: Transform2D.Transform,
    PreviousTransform2D: Transform2D.PreviousTransform,
    CrewTag,
    CrewIdentity,
    CrewLocalPos,
    CrewVitals,
    CrewCarry,
    CrewState,
    BotOrder,
    CrewRenderable,
    CrewVisual,
    TrackEntityTag,
    TrackEntityData,
    TrackRenderable,
    TrackVisual,
    RaiderTag,
    RaiderData,
    RaiderState,
    RaiderRenderable,
    RaiderVisual,
    ProjectileTag,
    ProjectileData,
    ProjectileRenderable,
    CrisisTag,
    CrisisData,
    CrisisRenderable,
    CrisisVisual,
  },
  resources: {
    Time,
    Rng,
    Tuning,
    Frontier,
    CampaignState,
    TrainState,
    StationOccupancy,
    Settings,
    PointerAim,
    Input,
  },
  events: {
    UiIntent,
    FeedbackEvent,
  },
});

type SchemaOf = typeof schema;
export interface GameSchema extends SchemaOf {}

const named: GameSchema = schema;
export const Game = Schema.bind(named, Root);

export const GameFlow = Machine.make(
  Game,
  'Ashline/GameFlow',
  {
    Title: {},
    RouteMap: {},
    Running: {},
    Workshop: {},
    Paused: {},
    Wrecked: z.object({ cause: wreckCauseSchema }),
  },
  {
    transitions: {
      Title: ['RouteMap', 'Workshop', 'Running'],
      RouteMap: ['Running', 'Workshop', 'Title'],
      Running: ['Paused', 'Workshop', 'Wrecked'],
      Paused: ['Running', 'RouteMap', 'Title'],
      Workshop: ['RouteMap', 'Title'],
      Wrecked: ['Running', 'RouteMap', 'Title'],
    },
  },
);

export const isRunning = Condition.inState(GameFlow, 'Running');
export const isNotRunning = Condition.not(isRunning);

export const LegEntities = EntityScope.make(Game, 'Ashline/LegEntities');
