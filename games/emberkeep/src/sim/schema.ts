import {
  Clock,
  createTransform2DFragment,
  deadlineSchema,
  Descriptor,
  EntityScope,
  Machine,
  Random,
  Schema,
  type AudioService,
  type InputCapture,
} from 'brought/core';
import { z } from 'zod';
import {
  actorKindSchema,
  defeatCauseSchema,
  enemyKindSchema,
  projectileKindSchema,
  toastCodeSchema,
  tuningSchema,
  zoneIdSchema,
  type DefeatCause,
  type EnemyKind,
  type ProjectileKind,
  type UpgradeTrack,
  type ZoneId,
} from '../data/schemas.ts';
import type { makeControls } from './controls.ts';

export const STEP = Clock.hz(60);

export const Root = Schema.defineRoot('Emberkeep');

export const Transform2D = createTransform2DFragment('Emberkeep');

export const Time = Clock.resource('Emberkeep/Time', STEP);
export const Rng = Descriptor.ConstructedResource(Random.codec)('Emberkeep/Rng');
export const Tuning = Descriptor.ConstructedResource(tuningSchema)('Emberkeep/Tuning');

export const pendingZoneEntrySchema = z.object({
  zoneId: zoneIdSchema,
  entry: z.string().min(1),
});

export const worldProgressSchema = z.object({
  zoneId: zoneIdSchema,
  openedChests: z.array(z.string()),
  defeatedSpawnIds: z.array(z.string()),
  hasCryptKey: z.boolean(),
  cryptGateUnlocked: z.boolean(),
  bossDefeated: z.boolean(),
  enemiesSlain: z.int().min(0),
  parriesLanded: z.int().min(0),
  goldCollected: z.int().min(0),
  runStartStep: z.int().min(0),
  pendingZoneEntry: pendingZoneEntrySchema.nullable(),
});
export type WorldProgressData = z.infer<typeof worldProgressSchema>;

export const WorldProgress = Descriptor.ConstructedResource(worldProgressSchema)(
  'Emberkeep/WorldProgress',
);

export const toastStateSchema = z.object({
  code: toastCodeSchema.nullable(),
  amount: z.int().min(0),
  expireAt: deadlineSchema(STEP).nullable(),
});
export type ToastStateData = z.infer<typeof toastStateSchema>;

export const ToastState = Descriptor.ConstructedResource(toastStateSchema)('Emberkeep/ToastState');

export interface PointerHoldState {
  readonly shieldHeld: boolean;
  readonly aimX: number;
  readonly aimY: number;
}

export const PointerHold = Descriptor.TransientResource<PointerHoldState>()(
  'Emberkeep/PointerHold',
);

// Services
export const ControlsInput = Descriptor.Service<
  InputCapture.SourceOf<ReturnType<typeof makeControls>>
>()('Emberkeep/Controls');

export const Input = Descriptor.TransientResource<
  InputCapture.SnapshotOf<typeof ControlsInput>
>()('Emberkeep/Input');

export const AudioServiceDesc = Descriptor.Service<AudioService>()('Emberkeep/Audio');

// Tags
export const PlayerTag = Descriptor.Tag('Emberkeep/PlayerTag');
export const EnemyTag = Descriptor.Tag('Emberkeep/EnemyTag');
export const ProjectileTag = Descriptor.Tag('Emberkeep/ProjectileTag');

// Components
export const ActorRenderable = Descriptor.ConstructedComponent(
  z.object({
    kind: actorKindSchema,
  }),
)('Emberkeep/ActorRenderable');

export const ActorVisual = Descriptor.ConstructedComponent(
  z.object({
    facingX: z.number(),
    facingY: z.number(),
    moving: z.boolean(),
    flashUntil: deadlineSchema(STEP).nullable(),
    attackArcSeq: z.int().min(0),
  }),
)('Emberkeep/ActorVisual');

export const Collider = Descriptor.ConstructedComponent(
  z.object({
    radius: z.number().positive(),
  }),
)('Emberkeep/Collider');

export const Health = Descriptor.ConstructedComponent(
  z.object({
    current: z.int().min(0),
    max: z.int().min(1),
  }),
)('Emberkeep/Health');

export const PlayerStats = Descriptor.ConstructedComponent(
  z.object({
    level: z.int().min(1),
    xp: z.int().min(0),
    gold: z.int().min(0),
    potions: z.int().min(0),
    maxPotions: z.int().min(1),
    bladeTier: z.int().min(0).max(3),
    armorTier: z.int().min(0).max(3),
    satchelTier: z.int().min(0).max(2),
    attackSeq: z.int().min(0),
    invulnUntil: deadlineSchema(STEP).nullable(),
    dashCooldownUntil: deadlineSchema(STEP).nullable(),
    parryCooldownUntil: deadlineSchema(STEP).nullable(),
    potionCooldownUntil: deadlineSchema(STEP).nullable(),
  }),
)('Emberkeep/PlayerStats');

export const PlayerCombatState = Descriptor.EntityState(
  'Emberkeep/PlayerCombatState',
  {
    idle: {},
    windup: z.object({
      endStep: deadlineSchema(STEP),
      dirX: z.number(),
      dirY: z.number(),
      attackSeq: z.int().min(1),
    }),
    active: z.object({
      endStep: deadlineSchema(STEP),
      dirX: z.number(),
      dirY: z.number(),
      attackSeq: z.int().min(1),
    }),
    recover: z.object({
      endStep: deadlineSchema(STEP),
    }),
    guarding: z.object({
      parryUntil: deadlineSchema(STEP).nullable(),
      dirX: z.number(),
      dirY: z.number(),
    }),
    dashing: z.object({
      endStep: deadlineSchema(STEP),
      dirX: z.number(),
      dirY: z.number(),
    }),
    hurt: z.object({
      endStep: deadlineSchema(STEP),
      knockX: z.number(),
      knockY: z.number(),
    }),
  },
  {
    transitions: {
      idle: ['windup', 'guarding', 'dashing', 'hurt'],
      windup: ['active', 'hurt', 'idle'],
      active: ['recover', 'hurt', 'idle'],
      recover: ['idle', 'dashing', 'guarding', 'hurt'],
      guarding: ['idle', 'windup', 'dashing', 'hurt'],
      dashing: ['idle'],
      hurt: ['idle'],
    },
  },
);

export const enemyAttackKindSchema = z.enum([
  'melee',
  'arrow',
  'warden_cleave',
  'warden_volley',
  'warden_charge',
]);
export type EnemyAttackKind = z.infer<typeof enemyAttackKindSchema>;

export const EnemyData = Descriptor.ConstructedComponent(
  z.object({
    spawnId: z.string(),
    kind: enemyKindSchema,
    homeX: z.number(),
    homeY: z.number(),
    lastHitAttackSeq: z.int().min(0),
    phase: z.int().min(1).max(2),
    patternIndex: z.int().min(0),
    cooldownUntil: deadlineSchema(STEP).nullable(),
  }),
)('Emberkeep/EnemyData');

export const EnemyAiState = Descriptor.EntityState(
  'Emberkeep/EnemyAiState',
  {
    idle: {},
    chase: {},
    windup: z.object({
      startStep: z.int().min(0),
      endStep: deadlineSchema(STEP),
      attackKind: enemyAttackKindSchema,
      dirX: z.number(),
      dirY: z.number(),
      targetX: z.number(),
      targetY: z.number(),
    }),
    active: z.object({
      endStep: deadlineSchema(STEP),
      attackKind: enemyAttackKindSchema,
      dirX: z.number(),
      dirY: z.number(),
      hasStruck: z.boolean(),
    }),
    recover: z.object({
      endStep: deadlineSchema(STEP),
    }),
    staggered: z.object({
      endStep: deadlineSchema(STEP),
    }),
  },
  {
    transitions: {
      idle: ['chase', 'staggered'],
      chase: ['idle', 'windup', 'staggered'],
      windup: ['active', 'staggered', 'idle'],
      active: ['recover', 'staggered', 'idle'],
      recover: ['chase', 'idle', 'staggered'],
      staggered: ['chase', 'idle'],
    },
  },
);

export const ProjectileRenderable = Descriptor.ConstructedComponent(
  z.object({
    kind: projectileKindSchema,
    reflected: z.boolean(),
  }),
)('Emberkeep/ProjectileRenderable');

export const ProjectileData = Descriptor.ConstructedComponent(
  z.object({
    vx: z.number(),
    vy: z.number(),
    damage: z.int().min(1),
    friendly: z.boolean(),
    expireAt: deadlineSchema(STEP),
    sourceKind: defeatCauseSchema,
  }),
)('Emberkeep/ProjectileData');

// Events
export type UiIntentPayload =
  | { readonly _tag: 'startGame' }
  | { readonly _tag: 'togglePause' }
  | { readonly _tag: 'openForge' }
  | { readonly _tag: 'closeForge' }
  | { readonly _tag: 'buyUpgrade'; readonly track: UpgradeTrack }
  | { readonly _tag: 'restart' }
  | { readonly _tag: 'interact' }
  | { readonly _tag: 'usePotion' }
  | { readonly _tag: 'returnToTitle' }
  | { readonly _tag: 'toggleMute' }
  | { readonly _tag: 'toggleReducedMotion' };

export const UiIntent = Descriptor.Event<UiIntentPayload>()('Emberkeep/UiIntent');

export type AimActionPayload =
  | { readonly _tag: 'attack'; readonly dirX: number; readonly dirY: number }
  | { readonly _tag: 'shieldSet'; readonly held: boolean; readonly dirX: number; readonly dirY: number };

export const AimActionIntent = Descriptor.Event<AimActionPayload>()('Emberkeep/AimAction');

export type FeedbackPayload =
  | { readonly _tag: 'sword_swing'; readonly x: number; readonly y: number; readonly dirX: number; readonly dirY: number; readonly bladeTier: number }
  | { readonly _tag: 'attack_hit'; readonly x: number; readonly y: number; readonly damage: number; readonly isBoss: boolean }
  | { readonly _tag: 'shield_block'; readonly x: number; readonly y: number; readonly blockedDamage: number }
  | { readonly _tag: 'shield_parry'; readonly x: number; readonly y: number; readonly reflected: boolean }
  | { readonly _tag: 'player_dash'; readonly x: number; readonly y: number; readonly dirX: number; readonly dirY: number }
  | { readonly _tag: 'player_damaged'; readonly x: number; readonly y: number; readonly damage: number; readonly cause: DefeatCause }
  | { readonly _tag: 'enemy_defeated'; readonly x: number; readonly y: number; readonly kind: EnemyKind; readonly gold: number; readonly xp: number }
  | { readonly _tag: 'projectile_fired'; readonly x: number; readonly y: number; readonly kind: ProjectileKind }
  | { readonly _tag: 'chest_opened'; readonly x: number; readonly y: number; readonly gold: number; readonly potions: number }
  | { readonly _tag: 'key_obtained'; readonly x: number; readonly y: number }
  | { readonly _tag: 'gate_unlocked'; readonly x: number; readonly y: number }
  | { readonly _tag: 'potion_used'; readonly x: number; readonly y: number; readonly healed: number }
  | { readonly _tag: 'shrine_rested'; readonly x: number; readonly y: number }
  | { readonly _tag: 'upgrade_purchased'; readonly track: UpgradeTrack; readonly tier: number }
  | { readonly _tag: 'level_up'; readonly x: number; readonly y: number; readonly level: number }
  | { readonly _tag: 'zone_changed'; readonly from: ZoneId; readonly to: ZoneId }
  | { readonly _tag: 'boss_phase2'; readonly x: number; readonly y: number }
  | { readonly _tag: 'victory'; readonly x: number; readonly y: number }
  | { readonly _tag: 'defeat'; readonly cause: DefeatCause }
  | { readonly _tag: 'ui_click' }
  | { readonly _tag: 'ui_denied' }
  | { readonly _tag: 'setting_toggled'; readonly setting: 'mute' | 'reduced_motion' };

export const FeedbackEvent = Descriptor.Event<FeedbackPayload>()('Emberkeep/Feedback');

// Schema Binding (named interface for crisp TS diagnostics)
const schema = Schema.fragment({
  components: {
    ...Transform2D.fragment.components,
    PlayerTag,
    EnemyTag,
    ProjectileTag,
    ActorRenderable,
    ActorVisual,
    Collider,
    Health,
    PlayerStats,
    PlayerCombatState,
    EnemyData,
    EnemyAiState,
    ProjectileRenderable,
    ProjectileData,
  },
  resources: {
    Time,
    Rng,
    Tuning,
    WorldProgress,
    ToastState,
    PointerHold,
    Input,
  },
  events: {
    UiIntent,
    AimActionIntent,
    FeedbackEvent,
  },
});

type SchemaOf = typeof schema;
export interface GameSchema extends SchemaOf {}

const named: GameSchema = schema;
export const Game = Schema.bind(named, Root);

export const GameFlow = Machine.make(
  Game,
  'Emberkeep/GameFlow',
  {
    Title: {},
    Playing: {},
    Forge: {},
    Paused: {},
    Won: {},
    Lost: z.object({ cause: defeatCauseSchema }),
  },
  {
    transitions: {
      Title: ['Playing'],
      Playing: ['Paused', 'Forge', 'Won', 'Lost'],
      Forge: ['Playing', 'Paused'],
      Paused: ['Playing', 'Title'],
      Won: ['Playing', 'Title'],
      Lost: ['Playing', 'Title'],
    },
  },
);

export const ZoneScope = EntityScope.make(Game, 'Emberkeep/ZoneScope');

export const initialWorldProgress = (runStartStep = 0): WorldProgressData => ({
  zoneId: 'village',
  openedChests: [],
  defeatedSpawnIds: [],
  hasCryptKey: false,
  cryptGateUnlocked: false,
  bossDefeated: false,
  enemiesSlain: 0,
  parriesLanded: 0,
  goldCollected: 0,
  runStartStep,
  pendingZoneEntry: null,
});

export const initialToastState = (): ToastStateData => ({
  code: null,
  amount: 0,
  expireAt: null,
});

export const initialPointerHold = (): PointerHoldState => ({
  shieldHeld: false,
  aimX: 0,
  aimY: 1,
});
