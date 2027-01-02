import {
  Clock,
  Controls,
  Descriptor,
  Gamepad,
  InputCapture,
  Keyboard,
  Machine,
  Pointer,
  Random,
  Schema,
  actionBufferSchema,
  coyoteWindowSchema,
  createBroughtClock,
  createTransform3DFragment,
  deadlineSchema,
  type AudioService,
  z,
} from 'brought/core';
import {
  CombatFeedbackEvent,
  HostIntentEvent,
  SfxEvent,
  SimLogEventDescriptor,
} from './events.ts';
import {
  EnemyArchetypeSchema,
  GameTuningSchema,
  RuneIdSchema,
  ZoneIdSchema,
} from './tuning.ts';

export const DEFAULT_TARGET_FPS = 60 as const;

export const gameClock = createBroughtClock(DEFAULT_TARGET_FPS, 'Game/Time');
export const uiClock = createBroughtClock(DEFAULT_TARGET_FPS, 'Game/UiTime');

export type GameClock = typeof gameClock;
export type UiClock = typeof uiClock;

export function createGameClock(): GameClock {
  return gameClock;
}

const ONE_STEP_DURATION = Clock.durationOfSteps(gameClock.step, 1);

/** Convert a dynamic tuning duration (seconds) into a validated 60 Hz Ritmo `Clock.Duration`. */
export function durationFromSec(seconds: number): Clock.Duration<60> {
  const res = Clock.durationRaw(gameClock.step, seconds);
  return res.ok ? res.value : ONE_STEP_DURATION;
}

/** Create a deterministic 60 Hz `Clock.Deadline` offset from `time` by `seconds` from tuning data. */
export function deadlineAfter(time: Clock.Time<60>, seconds: number): Clock.Deadline<60> {
  return Clock.deadline(time, durationFromSec(seconds));
}

export const Actions = Controls.actions({
  buttons: [
    'attack',
    'riftThrow',
    'warpStrike',
    'dash',
    'flask',
    'interact',
    'pause',
    'confirm',
    'restart',
    'choice1',
    'choice2',
    'choice3',
  ],
  vectors: ['move'],
});

export const keyBindings = {
  move: Keyboard.vector({
    up: ['w', 'ArrowUp'],
    down: ['s', 'ArrowDown'],
    left: ['a', 'ArrowLeft'],
    right: ['d', 'ArrowRight'],
  }),
  attack: ['j'],
  riftThrow: ['k'],
  warpStrike: ['q', 'l'],
  dash: [' ', 'Shift'],
  flask: ['f', 'h'],
  interact: ['e'],
  pause: ['p', 'Escape'],
  confirm: ['Enter'],
  restart: ['r'],
  choice1: ['1'],
  choice2: ['2'],
  choice3: ['3'],
} as const;

export const pointerBindings = {
  attack: ['primary'],
  riftThrow: ['secondary'],
} as const;

export const padBindings = {
  move: Gamepad.vector({
    stick: 'left',
    up: ['dpadUp'],
    down: ['dpadDown'],
    left: ['dpadLeft'],
    right: ['dpadRight'],
  }),
  attack: ['west', 'rightTrigger'],
  riftThrow: ['rightBumper'],
  warpStrike: ['leftBumper', 'leftTrigger'],
  dash: ['south'],
  flask: ['north'],
  interact: ['east'],
  pause: ['start'],
  confirm: ['south'],
  restart: ['select'],
  choice1: ['dpadLeft'],
  choice2: ['dpadUp'],
  choice3: ['dpadRight'],
} as const;

export function makeControls(devices: {
  readonly keyboard: Keyboard.Actions<typeof keyBindings>;
  readonly pointer?: Pointer.Actions<typeof pointerBindings>;
  readonly gamepad: Gamepad.Actions<typeof padBindings>;
}) {
  const pointer = devices.pointer ?? Pointer.scripted(pointerBindings, []);
  return Actions.merge({
    desktop: Actions.group({
      keyboard: devices.keyboard,
      pointer,
    }),
    gamepad: devices.gamepad,
  });
}

export function createIdleControlsSnapshot() {
  return Actions.idle({
    keyboard: Keyboard.idle(keyBindings),
    pointer: Pointer.idle(pointerBindings),
    gamepad: Gamepad.idle(padBindings),
  });
}

export const ControlsInput = Descriptor.Service<
  InputCapture.SourceOf<ReturnType<typeof makeControls>>
>()('Game/Controls');

export const Audio = Descriptor.Service<AudioService>()('Game/Audio');

export const Input = Descriptor.TransientResource<
  InputCapture.SnapshotOf<typeof ControlsInput>
>()('Game/Input');

// ── Saved & Transient Resources ─────────────────────────────────────────

export const TickCount = Descriptor.ConstructedResource(z.int().min(0))('Game/TickCount');
export const Rng = Descriptor.ConstructedResource(Random.codec)('Game/Rng');
export const Tuning = Descriptor.ConstructedResource(GameTuningSchema)('Game/Tuning');

const deadline60 = deadlineSchema(gameClock.step);

export const Director = Descriptor.ConstructedResource(
  z.object({
    currentZone: ZoneIdSchema,
    highestZoneUnlocked: ZoneIdSchema,
    waveIndex: z.int().min(0),
    zone0Cleared: z.boolean(),
    zone1Cleared: z.boolean(),
    zone2Cleared: z.boolean(),
    chronoUntil: deadline60.nullable(),
    chronoDurationSteps: z.int().min(1),
    chronoTriggerCount: z.int().min(0),
    kills: z.int().min(0),
    poiseBreaks: z.int().min(0),
    executions: z.int().min(0),
    riftRuptures: z.int().min(0),
    damageDealt: z.number().min(0),
    damageTaken: z.number().min(0),
    runStartStep: z.int().min(0),
    runEndStep: z.int().min(0).nullable(),
    activeShrineZone: ZoneIdSchema.nullable(),
    shrineChoices: z.array(RuneIdSchema),
    bossActive: z.boolean(),
    bossPhase: z.union([z.literal(1), z.literal(2)]),
    bossSummonedAdds: z.boolean(),
    playerAimX: z.number(),
    playerAimZ: z.number(),
    aimMode: z.enum(['keyboard', 'mouse', 'gamepad']),
    lastInputDevice: z.enum(['desktop', 'gamepad']).nullable(),
  }),
)('Game/Director');

// ── Shared 3D Transform Fragment & Visual Identity ──────────────────────

export const transform3D = createTransform3DFragment('Game');

export const Renderable3DKindSchema = z.enum([
  'hero',
  'enemy_stalker',
  'enemy_caster',
  'enemy_sentinel',
  'boss_warden',
  'riftblade',
  'projectile_enemy',
  'projectile_gale',
  'xp_shard',
  'shrine',
  'pillar',
  'gate',
  'rift_echo',
]);
export type Renderable3DKind = z.infer<typeof Renderable3DKindSchema>;

export const Renderable3D = Descriptor.ConstructedComponent(
  z.object({
    kind: Renderable3DKindSchema,
    variant: z.int().min(0),
  }),
)('Game/Renderable3D');

export const Velocity3D = Descriptor.ConstructedComponent(
  z.object({
    vx: z.number(),
    vy: z.number(),
    vz: z.number(),
  }),
)('Game/Velocity3D');

export const ColliderCylinder = Descriptor.ConstructedComponent(
  z.object({
    radius: z.number().positive(),
    height: z.number().positive(),
  }),
)('Game/ColliderCylinder');

export const Health = Descriptor.ConstructedComponent(
  z.object({
    hp: z.number().min(0),
    maxHp: z.number().positive(),
  }),
)('Game/Health');

export const Poise = Descriptor.ConstructedComponent(
  z.object({
    poise: z.number().min(0),
    maxPoise: z.number().positive(),
    staggeredUntil: deadline60.nullable(),
    regenAfter: deadline60.nullable(),
  }),
)('Game/Poise');

// ── Hero Components & EntityState ───────────────────────────────────────

export const HeroTag = Descriptor.ConstructedComponent(
  z.object({
    facingYaw: z.number(),
    aether: z.number().min(0),
    maxAether: z.number().positive(),
    attackPower: z.number().positive(),
    dashCharges: z.int().min(0),
    maxDashCharges: z.int().min(1),
    dashRechargeAt: deadline60.nullable(),
    invulnUntil: deadline60.nullable(),
    hyperArmorUntil: deadline60.nullable(),
    throwCooldownUntil: deadline60.nullable(),
    warpCooldownUntil: deadline60.nullable(),
    comboStep: z.int().min(0).max(4),
    comboResetAt: deadline60.nullable(),
    attackBuffer: actionBufferSchema(gameClock.step),
    dashBuffer: actionBufferSchema(gameClock.step),
    dodgeCoyote: coyoteWindowSchema(gameClock.step),
    chronoCritReady: z.boolean(),
    hitFlashUntil: deadline60.nullable(),
  }),
)('Game/Hero');

export const HeroCombatState = Descriptor.EntityState(
  'Game/HeroCombatState',
  {
    Idle: {},
    Charging: z.object({
      startedStep: z.int().min(0),
    }),
    Attacking: z.object({
      comboStep: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
      hitApplied: z.boolean(),
      windupEnd: deadline60,
      activeEnd: deadline60,
      recoveryEnd: deadline60,
      dirX: z.number(),
      dirZ: z.number(),
    }),
    Dashing: z.object({
      endAt: deadline60,
      dirX: z.number(),
      dirZ: z.number(),
      chronoTriggered: z.boolean(),
    }),
    WarpStriking: z.object({
      endAt: deadline60,
      fromX: z.number(),
      fromZ: z.number(),
      targetX: z.number(),
      targetZ: z.number(),
      landed: z.boolean(),
    }),
    Hitstun: z.object({
      endAt: deadline60,
    }),
    Dead: z.object({
      diedAtStep: z.int().min(0),
    }),
  },
  {
    transitions: {
      Idle: ['Charging', 'Attacking', 'Dashing', 'WarpStriking', 'Hitstun', 'Dead'],
      Charging: ['Idle', 'Attacking', 'Dashing', 'WarpStriking', 'Hitstun', 'Dead'],
      Attacking: ['Idle', 'Charging', 'Attacking', 'Dashing', 'WarpStriking', 'Hitstun', 'Dead'],
      Dashing: ['Idle', 'Attacking', 'WarpStriking', 'Dead'],
      WarpStriking: ['Idle', 'Dashing', 'Dead'],
      Hitstun: ['Idle', 'Dashing', 'Dead'],
      Dead: ['Idle'],
    },
  },
);

export const PlayerProgression = Descriptor.ConstructedComponent(
  z.object({
    level: z.int().min(1),
    xp: z.int().min(0),
    xpToNext: z.int().min(1),
    flaskCharges: z.int().min(0),
    maxFlaskCharges: z.int().min(1),
    flaskProgress: z.number().min(0),
    runes: z.array(RuneIdSchema),
  }),
)('Game/PlayerProgression');

// ── Signature Spectral Riftblade Entity ─────────────────────────────────

export const Riftblade = Descriptor.ConstructedComponent(
  z.object({
    spinAngle: z.number(),
    tetheredCount: z.int().min(0),
    hitEntityIds: z.array(z.int().min(0)),
  }),
)('Game/Riftblade');

export const RiftbladeState = Descriptor.EntityState(
  'Game/RiftbladeState',
  {
    Stowed: {},
    Flying: z.object({
      dirX: z.number(),
      dirZ: z.number(),
      distanceTraveled: z.number().min(0),
      maxDistance: z.number().positive(),
    }),
    Planted: z.object({
      plantedAtStep: z.int().min(0),
      expiresAt: deadline60,
    }),
    Recalling: z.object({
      originX: z.number(),
      originZ: z.number(),
      ripBonus: z.number().positive(),
    }),
  },
  {
    transitions: {
      Stowed: ['Flying'],
      Flying: ['Planted', 'Recalling', 'Stowed'],
      Planted: ['Recalling', 'Stowed'],
      Recalling: ['Stowed'],
    },
  },
);

export const RiftTetherMark = Descriptor.ConstructedComponent(
  z.object({
    markedUntil: deadline60.nullable(),
    stacks: z.int().min(0),
  }),
)('Game/RiftTetherMark');

// ── Enemies, Boss, Projectiles, Telegraphs, Pickups & World Props ───────

export const Enemy = Descriptor.ConstructedComponent(
  z.object({
    archetype: EnemyArchetypeSchema,
    zone: ZoneIdSchema,
    homeX: z.number(),
    homeZ: z.number(),
    facingYaw: z.number(),
    attackPattern: z.int().min(0),
    phaseUnits: z.int().min(0),
    phaseTargetUnits: z.int().min(1),
    cooldownUnits: z.int().min(0),
    hitHeroThisSwing: z.boolean(),
    targetX: z.number(),
    targetZ: z.number(),
    strafeSign: z.union([z.literal(-1), z.literal(1)]),
    hitFlashUntil: deadline60.nullable(),
  }),
)('Game/Enemy');

export const EnemyState = Descriptor.EntityState(
  'Game/EnemyState',
  {
    Idle: {},
    Chase: {},
    Windup: z.object({
      pattern: z.int().min(0),
    }),
    Active: z.object({
      pattern: z.int().min(0),
    }),
    Recovery: {},
    Staggered: z.object({
      endAt: deadline60,
    }),
    Dead: z.object({
      diedAtStep: z.int().min(0),
    }),
  },
  {
    transitions: {
      Idle: ['Chase', 'Staggered', 'Dead'],
      Chase: ['Idle', 'Windup', 'Staggered', 'Dead'],
      Windup: ['Active', 'Staggered', 'Dead'],
      Active: ['Recovery', 'Staggered', 'Dead'],
      Recovery: ['Chase', 'Windup', 'Staggered', 'Dead'],
      Staggered: ['Chase', 'Dead'],
      Dead: [],
    },
  },
);

export const Projectile = Descriptor.ConstructedComponent(
  z.object({
    owner: z.enum(['hero', 'enemy']),
    kind: z.enum(['void_bolt', 'gale_wave']),
    dirX: z.number(),
    dirZ: z.number(),
    speed: z.number().positive(),
    damage: z.number().positive(),
    poiseDamage: z.number().min(0),
    radius: z.number().positive(),
    expiresAt: deadline60,
    pierce: z.boolean(),
    hitIds: z.array(z.int().min(0)),
  }),
)('Game/Projectile');

export const Telegraph = Descriptor.ConstructedComponent(
  z.object({
    ownerEntityId: z.int().min(0),
    shape: z.enum(['circle', 'cone', 'line']),
    x: z.number(),
    z: z.number(),
    yaw: z.number(),
    radius: z.number().min(0),
    length: z.number().min(0),
    width: z.number().min(0),
    angleRad: z.number().min(0),
    progress: z.number().min(0).max(1),
    danger: z.boolean(),
  }),
)('Game/Telegraph');

export const XpShard = Descriptor.ConstructedComponent(
  z.object({
    xpValue: z.int().min(1),
    createdAtStep: z.int().min(0),
  }),
)('Game/XpShard');

export const RuneShrine = Descriptor.ConstructedComponent(
  z.object({
    zone: ZoneIdSchema,
    unlocked: z.boolean(),
    used: z.boolean(),
    interactRadius: z.number().positive(),
  }),
)('Game/RuneShrine');

export const RiftEcho = Descriptor.ConstructedComponent(
  z.object({
    detonateAt: deadline60,
    radius: z.number().positive(),
    damage: z.number().positive(),
    poiseDamage: z.number().min(0),
  }),
)('Game/RiftEcho');

export const ZoneGate = Descriptor.ConstructedComponent(
  z.object({
    zone: ZoneIdSchema,
    z: z.number(),
    halfWidth: z.number().positive(),
    open: z.boolean(),
  }),
)('Game/ZoneGate');

export const Obstacle = Descriptor.ConstructedComponent(
  z.object({
    zone: ZoneIdSchema,
    radius: z.number().positive(),
    height: z.number().positive(),
  }),
)('Game/Obstacle');

// ── Schema Binding & Named GameSchema ───────────────────────────────────

export const Root = Schema.defineRoot('Game');

const coreFragment = Schema.fragment({
  components: {
    Renderable3D,
    Velocity3D,
    ColliderCylinder,
    Health,
    Poise,
    HeroTag,
    HeroCombatState,
    PlayerProgression,
    Riftblade,
    RiftbladeState,
    RiftTetherMark,
    Enemy,
    EnemyState,
    Projectile,
    Telegraph,
    XpShard,
    RuneShrine,
    RiftEcho,
    ZoneGate,
    Obstacle,
  },
  resources: {
    Time: gameClock.Time,
    UiTime: uiClock.Time,
    TickCount,
    Rng,
    Tuning,
    Director,
    Input,
  },
  events: {
    SfxEvent,
    CombatFeedbackEvent,
    HostIntentEvent,
    SimLogEventDescriptor,
  },
});

const boundSchema = Schema.bind(transform3D, coreFragment, Root).schema;
type SchemaOf = typeof boundSchema;
export interface GameSchema extends SchemaOf {}

export function bindGame() {
  const named: GameSchema = boundSchema;
  const Game = Schema.bind(named, Root);
  const GameFlow = Machine.make(
    Game,
    'Game/GameFlow',
    {
      Title: {},
      Playing: {},
      Paused: {},
      ShrineChoice: {},
      Victory: {},
      Defeat: {},
    },
    {
      transitions: {
        Title: ['Playing'],
        Playing: ['Paused', 'ShrineChoice', 'Victory', 'Defeat', 'Title'],
        Paused: ['Playing', 'Title'],
        ShrineChoice: ['Playing', 'Paused'],
        Victory: ['Playing', 'Title'],
        Defeat: ['Playing', 'Title'],
      },
    },
  );
  return { Game, GameFlow };
}

export type BoundGameBundle = ReturnType<typeof bindGame>;
export type BoundGame = BoundGameBundle['Game'];
export type GameFlowMachine = BoundGameBundle['GameFlow'];
