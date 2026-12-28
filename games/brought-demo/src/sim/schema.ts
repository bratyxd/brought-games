import {
  Descriptor,
  Machine,
  Random,
  Schema,
  codec,
  createBroughtClock,
  createTransform3DFragment,
  deadlineSchema,
  vec3Schema,
  z,
  type InputCapture,
} from 'brought';
import type { ArenaPhysicsCollider } from './arenaPhysics.ts';
import type { PrismAimSnapshot, PrismKeyboardDevice } from './controls.ts';

export const CLOCK = createBroughtClock(60, 'Game/Time');
export const STEP = CLOCK.step;
export const Time = CLOCK.Time;

export const T3D = createTransform3DFragment('Game');

export interface PulseChargeValue {
  readonly basisPoints: number;
  readonly ratio: number;
}

/**
 * Zod 4 `codec()` storing pulse energy as an exact integer (`0..1000` basis points)
 * in JSON snapshots while exposing a derived `{ basisPoints, ratio }` value at runtime.
 */
export const PulseChargeCodec = codec(
  z.codec(
    z.int().min(0).max(1000),
    z.object({
      basisPoints: z.int().min(0).max(1000),
      ratio: z.number().min(0).max(1),
    }),
    {
      decode: (basisPoints): PulseChargeValue => ({
        basisPoints,
        ratio: basisPoints / 1000,
      }),
      encode: (value) => value.basisPoints,
    },
  ),
);

export const makePulseCharge = (basisPoints: number): PulseChargeValue => {
  const clamped = Math.max(0, Math.min(1000, Math.round(basisPoints)));
  return { basisPoints: clamped, ratio: clamped / 1000 };
};

export const RenderableKindSchema = z.enum([
  'player',
  'drone-orbiter',
  'drone-striker',
  'projectile',
  'shard',
  'pillar',
  'pulse-ring',
]);
export type RenderableKind = z.infer<typeof RenderableKindSchema>;

export const EnemyVariantSchema = z.enum(['orbiter', 'striker']);
export type EnemyVariant = z.infer<typeof EnemyVariantSchema>;

// ── Components ──────────────────────────────────────────────────────────

export const Renderable = Descriptor.ConstructedComponent(
  z.object({
    kind: RenderableKindSchema,
  }),
)('Game/Renderable');

export const VisualState = Descriptor.ConstructedComponent(
  z.object({
    flashUntil: deadlineSchema(STEP).nullable(),
    accent: z.number().min(0).max(1),
  }),
)('Game/VisualState');

export const Velocity3D = Descriptor.ConstructedComponent(vec3Schema)('Game/Velocity3D');

export const Collider = Descriptor.ConstructedComponent(
  z.object({
    radius: z.number().positive(),
  }),
)('Game/Collider');

export const Player = Descriptor.ConstructedComponent(
  z.object({
    hp: z.int().min(0),
    maxHp: z.int().min(1),
    invulnUntil: deadlineSchema(STEP).nullable(),
    nextFireAt: deadlineSchema(STEP),
    nextPulseAt: deadlineSchema(STEP),
    facingYaw: z.number(),
  }),
)('Game/Player');

export const PulseCharge = Descriptor.ConstructedComponent(PulseChargeCodec)('Game/PulseCharge');

export const Enemy = Descriptor.ConstructedComponent(
  z.object({
    variant: EnemyVariantSchema,
    hp: z.int().min(1),
    maxHp: z.int().min(1),
    orbitRadius: z.number().positive(),
    orbitAngle: z.number(),
    orbitSpeed: z.number(),
    points: z.int().positive(),
    hoverHeight: z.number(),
  }),
)('Game/Enemy');

export const Projectile = Descriptor.ConstructedComponent(
  z.object({
    damage: z.int().positive(),
    expiresAt: deadlineSchema(STEP),
  }),
)('Game/Projectile');

export const Shard = Descriptor.ConstructedComponent(
  z.object({
    value: z.int().positive(),
    expiresAt: deadlineSchema(STEP),
    bobPhase: z.number(),
  }),
)('Game/Shard');

export const PulseWave = Descriptor.ConstructedComponent(
  z.object({
    startedAt: deadlineSchema(STEP),
    expiresAt: deadlineSchema(STEP),
    maxRadius: z.number().positive(),
  }),
)('Game/PulseWave');

// ── Services ────────────────────────────────────────────────────────────

export const ControlsInput = Descriptor.Service<
  InputCapture.SourceOf<PrismKeyboardDevice>
>()('Game/ControlsInput');

export const AimInput = Descriptor.Service<
  InputCapture.Source<PrismAimSnapshot>
>()('Game/AimInput');

export const ArenaCollider = Descriptor.Service<ArenaPhysicsCollider>()('Game/ArenaCollider');

// ── Resources ───────────────────────────────────────────────────────────

export const Rng = Descriptor.ConstructedResource(Random.codec)('Game/Rng');

export const ArenaState = Descriptor.ConstructedResource(
  z.object({
    score: z.int().min(0),
    highScore: z.int().min(0),
    wave: z.int().min(1),
    waveKills: z.int().min(0),
    waveTargetKills: z.int().min(1),
    shardsCollected: z.int().min(0),
    totalKills: z.int().min(0),
    nextSpawnAt: deadlineSchema(STEP),
    combo: z.int().min(0),
    comboExpiresAt: deadlineSchema(STEP).nullable(),
  }),
)('Game/ArenaState');

export const Input = Descriptor.TransientResource<
  InputCapture.SnapshotOf<typeof ControlsInput>
>()('Game/Input');

export const Aim = Descriptor.TransientResource<
  InputCapture.SnapshotOf<typeof AimInput>
>()('Game/Aim');

// ── Events ──────────────────────────────────────────────────────────────

export type HostIntentPayload =
  | { readonly kind: 'togglePause' }
  | { readonly kind: 'restart' }
  | { readonly kind: 'pulse' };

export interface PulseTriggeredPayload {
  readonly originX: number;
  readonly originZ: number;
  readonly radius: number;
}

export type GameSfxPayload =
  | { readonly kind: 'shoot'; readonly pan: number }
  | { readonly kind: 'pulse'; readonly hits: number }
  | { readonly kind: 'enemyHit'; readonly pan: number }
  | {
      readonly kind: 'enemyDestroyed';
      readonly variant: EnemyVariant;
      readonly pan: number;
    }
  | { readonly kind: 'shardPickup'; readonly combo: number; readonly pan: number }
  | { readonly kind: 'playerHit'; readonly remainingHp: number }
  | { readonly kind: 'waveUp'; readonly wave: number }
  | { readonly kind: 'gameOver'; readonly score: number }
  | { readonly kind: 'uiClick' };

export const HostIntent = Descriptor.Event<HostIntentPayload>()('Game/HostIntent');

export const PulseTriggered = Descriptor.Event<PulseTriggeredPayload>()('Game/PulseTriggered');

export const GameSfxEvent = Descriptor.Event<GameSfxPayload>()('Game/SfxEvent');

// ── Bound Schema & State Machine ────────────────────────────────────────

export const Root = Schema.defineRoot('Game');

const coreFragment = Schema.fragment({
  components: {
    Renderable,
    VisualState,
    Velocity3D,
    Collider,
    Player,
    PulseCharge,
    Enemy,
    Projectile,
    Shard,
    PulseWave,
  },
  resources: {
    Time,
    Rng,
    ArenaState,
    Input,
    Aim,
  },
  events: {
    HostIntent,
    PulseTriggered,
    GameSfxEvent,
  },
});

const bound = Schema.bind(T3D, coreFragment, Root);

type SchemaOf = typeof bound.schema;
export interface GameSchema extends SchemaOf {}

export const Game = bound;

export const GameFlow = Machine.make(
  Game,
  'Game/Flow',
  {
    Playing: {},
    Paused: {},
    GameOver: z.object({
      finalScore: z.int().min(0),
      wavesCleared: z.int().min(0),
    }),
  },
  {
    transitions: {
      Playing: ['Paused', 'GameOver'],
      Paused: ['Playing'],
      GameOver: ['Playing'],
    },
  },
);
