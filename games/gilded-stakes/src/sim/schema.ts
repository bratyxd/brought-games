import { Clock, Descriptor, Machine, Random, Schema } from '@typeonce/ritmo';
import { createTransform2DFragment, deadlineSchema } from 'brought/core';
import { z } from 'zod';
import { Input } from './controls.ts';
import { tuningSchema } from './tuning.ts';

export const STEP = Clock.hz(60);

export const sideSchema = z.enum(['player', 'ai']);
export type Side = z.infer<typeof sideSchema>;

export const laneIdSchema = z.enum(['vault', 'ward', 'raid']);
export type LaneId = z.infer<typeof laneIdSchema>;

export const dieSlotSchema = z.union([z.literal(0), z.literal(1)]);
export type DieSlot = z.infer<typeof dieSlotSchema>;

export const seatSchema = z.object({
  bankedGold: z.int().min(0),
  lockedTier: z.int().min(0),
  shield: z.int().min(0),
  luckyCoins: z.int().min(0),
  raidsDealt: z.int().min(0),
  bustCount: z.int().min(0),
  crownSweeps: z.int().min(0),
});
export type SeatState = z.infer<typeof seatSchema>;

export const matchStateSchema = z.object({
  player: seatSchema,
  ai: seatSchema,
  matchIndex: z.int().min(1),
});
export type MatchStateData = z.infer<typeof matchStateSchema>;

export const lastSummarySchema = z.discriminatedUnion('_tag', [
  z.object({
    _tag: z.literal('Rolled'),
    side: sideSchema,
    d0: z.int().min(1).max(6),
    d1: z.int().min(1).max(6),
    isDoubles: z.boolean(),
  }),
  z.object({
    _tag: z.literal('Slotted'),
    side: sideSchema,
    pip: z.int().min(1).max(6),
    lane: laneIdSchema,
    gain: z.int().min(1),
    doublesBonus: z.int().min(0),
    chainBonus: z.int().min(0),
  }),
  z.object({
    _tag: z.literal('Banked'),
    side: sideSchema,
    goldAdded: z.int().min(0),
    shieldAdded: z.int().min(0),
    raidDealt: z.int().min(0),
    shieldBroken: z.int().min(0),
    goldDrained: z.int().min(0),
    milestoneLocked: z.int().min(1).nullable(),
    crownSweep: z.boolean(),
  }),
  z.object({
    _tag: z.literal('Busted'),
    side: sideSchema,
    lostVault: z.int().min(0),
    lostWard: z.int().min(0),
    lostRaid: z.int().min(0),
  }),
  z.object({
    _tag: z.literal('CoinReroll'),
    side: sideSchema,
    wasRescue: z.boolean(),
  }),
]);
export type LastSummary = z.infer<typeof lastSummarySchema>;

export const turnStateSchema = z.object({
  activeSide: sideSchema,
  turnNumber: z.int().min(1),
  claimedFaces: z.array(z.int().min(1).max(6)).max(6).readonly(),
  pendingVault: z.int().min(0),
  vaultCount: z.int().min(0),
  pendingWard: z.int().min(0),
  wardCount: z.int().min(0),
  pendingRaid: z.int().min(0),
  raidCount: z.int().min(0),
  coinUsedThisRoll: z.boolean(),
  rollSerial: z.int().min(0),
  aiNextActionAt: deadlineSchema(STEP).nullable(),
  lastSummary: lastSummarySchema.nullable(),
});
export type TurnStateData = z.infer<typeof turnStateSchema>;

export const dieActorSchema = z.object({
  slot: dieSlotSchema,
});
export type DieActorData = z.infer<typeof dieActorSchema>;

export const dieVisualSchema = z.object({
  face: z.int().min(1).max(6),
  visible: z.boolean(),
  valid: z.boolean(),
  selected: z.boolean(),
  isDoubles: z.boolean(),
  ownerSide: sideSchema,
  rollSerial: z.int().min(0),
});
export type DieVisualData = z.infer<typeof dieVisualSchema>;

export const laneTokenSchema = z.object({
  lane: laneIdSchema,
  slotIndex: z.int().min(0).max(5),
  pip: z.int().min(1).max(6),
  power: z.int().min(1),
  ownerSide: sideSchema,
  isDoubles: z.boolean(),
});
export type LaneTokenData = z.infer<typeof laneTokenSchema>;

export type FlowIntentPayload =
  | { readonly _tag: 'StartGame' }
  | { readonly _tag: 'TogglePause' }
  | { readonly _tag: 'RestartGame' };

export type TurnIntentAction =
  | { readonly _tag: 'Roll' }
  | { readonly _tag: 'SelectDie'; readonly dieIndex: DieSlot }
  | { readonly _tag: 'AssignLane'; readonly lane: LaneId; readonly dieIndex?: DieSlot }
  | { readonly _tag: 'Push' }
  | { readonly _tag: 'Bank' }
  | { readonly _tag: 'UseLuckyCoin' }
  | { readonly _tag: 'AcceptBust' };

export interface TurnIntentPayload {
  readonly side: Side;
  readonly action: TurnIntentAction;
}

export type TurnEventPayload =
  | { readonly _tag: 'MatchStarted'; readonly matchIndex: number }
  | {
      readonly _tag: 'RollResolved';
      readonly side: Side;
      readonly d0: number;
      readonly d1: number;
      readonly valid0: boolean;
      readonly valid1: boolean;
      readonly isDoubles: boolean;
      readonly busted: boolean;
      readonly rescueOffered: boolean;
    }
  | { readonly _tag: 'DieSelected'; readonly side: Side; readonly dieIndex: DieSlot; readonly pip: number }
  | {
      readonly _tag: 'DieSlotted';
      readonly side: Side;
      readonly lane: LaneId;
      readonly pip: number;
      readonly gain: number;
      readonly chainBonus: number;
      readonly doublesBonus: number;
      readonly slotIndex: number;
    }
  | {
      readonly _tag: 'CoinSpent';
      readonly side: Side;
      readonly wasRescue: boolean;
      readonly coinsRemaining: number;
    }
  | {
      readonly _tag: 'TurnBanked';
      readonly side: Side;
      readonly goldAdded: number;
      readonly shieldAdded: number;
      readonly raidDealt: number;
      readonly newGold: number;
      readonly newShield: number;
    }
  | { readonly _tag: 'MilestoneLocked'; readonly side: Side; readonly tier: number }
  | {
      readonly _tag: 'RaidHit';
      readonly attacker: Side;
      readonly target: Side;
      readonly shieldBroken: number;
      readonly goldDrained: number;
    }
  | { readonly _tag: 'CrownSweep'; readonly side: Side; readonly bonusGold: number }
  | {
      readonly _tag: 'TurnBusted';
      readonly side: Side;
      readonly lostVault: number;
      readonly lostWard: number;
      readonly lostRaid: number;
    }
  | {
      readonly _tag: 'MatchEnded';
      readonly winner: Side;
      readonly playerGold: number;
      readonly aiGold: number;
      readonly turns: number;
    };

export type SfxCue =
  | 'uiClick'
  | 'diceRoll'
  | 'dieSelect'
  | 'slotVault'
  | 'slotWard'
  | 'slotRaid'
  | 'coinSpend'
  | 'bank'
  | 'milestoneLock'
  | 'raidHit'
  | 'bust'
  | 'crownSweep'
  | 'victory'
  | 'defeat';

export interface SfxEventPayload {
  readonly cue: SfxCue;
  readonly combo?: number;
  readonly intensity?: number;
}

export type UiToggleEventPayload =
  | { readonly _tag: 'ToggleMute' }
  | { readonly _tag: 'ToggleReducedMotion' };

export const Time = Clock.resource('Game/Time', STEP);
export const Rng = Descriptor.ConstructedResource(Random.codec)('Game/Rng');
export const Tuning = Descriptor.ConstructedResource(tuningSchema)('Game/Tuning');
export const MatchState = Descriptor.ConstructedResource(matchStateSchema)('Game/MatchState');
export const TurnState = Descriptor.ConstructedResource(turnStateSchema)('Game/TurnState');

export const DieActor = Descriptor.ConstructedComponent(dieActorSchema)('Game/DieActor');
export const DieVisual = Descriptor.ConstructedComponent(dieVisualSchema)('Game/DieVisual');
export const LaneToken = Descriptor.ConstructedComponent(laneTokenSchema)('Game/LaneToken');

export const FlowIntent = Descriptor.Event<FlowIntentPayload>()('Game/FlowIntent');
export const TurnIntent = Descriptor.Event<TurnIntentPayload>()('Game/TurnIntent');
export const TurnEvent = Descriptor.Event<TurnEventPayload>()('Game/TurnEvent');
export const SfxEvent = Descriptor.Event<SfxEventPayload>()('Game/SfxEvent');
export const UiToggleEvent = Descriptor.Event<UiToggleEventPayload>()('Game/UiToggleEvent');

export const Transform2DFrag = createTransform2DFragment('Game');

const Root = Schema.defineRoot('Game');

const coreFragment = Schema.fragment({
  components: {
    DieActor,
    DieVisual,
    LaneToken,
  },
  resources: {
    Time,
    Rng,
    Tuning,
    MatchState,
    TurnState,
    Input,
  },
  events: {
    FlowIntent,
    TurnIntent,
    TurnEvent,
    SfxEvent,
    UiToggleEvent,
  },
});

const bound = Schema.bind(coreFragment, Transform2DFrag, Root);
type SchemaOf = typeof bound.schema;
export interface GameSchema extends SchemaOf {}

const named: GameSchema = bound.schema;
export const Game = Schema.bind(named, Root);

export const GameFlow = Machine.make(
  Game,
  'Game/GameFlow',
  {
    Title: {},
    Playing: {},
    Paused: {},
    GameOver: z.object({
      winner: sideSchema,
      playerGold: z.int().min(0),
      aiGold: z.int().min(0),
      turns: z.int().min(1),
    }),
  },
  {
    transitions: {
      Title: ['Playing'],
      Playing: ['Paused', 'GameOver'],
      Paused: ['Playing'],
      GameOver: ['Playing'],
    },
  },
);

export const TurnPhase = Machine.make(
  Game,
  'Game/TurnPhase',
  {
    ReadyToRoll: {},
    ChooseSlot: z.object({
      d0: z.int().min(1).max(6),
      d1: z.int().min(1).max(6),
      selectedIndex: dieSlotSchema,
      isDoubles: z.boolean(),
    }),
    DecidePushOrBank: {},
    BustRescue: z.object({
      d0: z.int().min(1).max(6),
      d1: z.int().min(1).max(6),
    }),
  },
  {
    transitions: {
      ReadyToRoll: ['ChooseSlot', 'BustRescue', 'ReadyToRoll'],
      ChooseSlot: ['DecidePushOrBank', 'ChooseSlot', 'BustRescue', 'ReadyToRoll'],
      DecidePushOrBank: ['ChooseSlot', 'BustRescue', 'ReadyToRoll'],
      BustRescue: ['ChooseSlot', 'ReadyToRoll'],
    },
  },
);

export type GameFlowState = Machine.StateOf<typeof GameFlow>;
export type TurnPhaseState = Machine.StateOf<typeof TurnPhase>;
