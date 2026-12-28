import {
  Clock,
  createNoopAudioService,
  Random,
  Snapshot,
  type AudioService,
  type Debug,
  type InputCapture,
} from 'brought/core';
import {
  makeControls,
  makeIdleControlsSnapshot,
  makeScriptedControls,
} from './controls.ts';
import {
  AudioServiceDesc,
  ControlsInput,
  Game,
  GameFlow,
  STEP,
  initialPointerHold,
  initialToastState,
  initialWorldProgress,
} from './schema.ts';
import { ResolveCombatHits } from './systems/combat.ts';
import { StepEnemyAI, StepProjectiles } from './systems/enemies.ts';
import {
  AdvanceTime,
  CaptureInput,
  HandleFlowAndSettings,
  HandleForgePurchases,
  SpawnInitialWorld,
  isPlaying,
} from './systems/flow.ts';
import {
  ApplyZoneTransition,
  SnapshotPrevTransforms,
  StepPlayerInputAndMovement,
  StepPlayerInteract,
} from './systems/player.ts';
import { DEFAULT_TUNING } from './zones.ts';

export * from './controls.ts';
export * from './helpers.ts';
export * from './inspector.ts';
export * from './schema.ts';
export * from './systems/combat.ts';
export * from './systems/enemies.ts';
export * from './systems/flow.ts';
export * from './systems/player.ts';
export * from './zones.ts';

// Updated whenever saved schemas change (verified by ritmo-devtools lint)
export const SAVE_FINGERPRINT = 'da73908f2b92f522' as const;

export const DEFAULT_SEED = 0x0e11be21;

export const setup = Game.Schedule(SpawnInitialWorld, Game.Schedule.applyDeferred());

export const update = Game.Schedule(
  CaptureInput,
  HandleFlowAndSettings,
  Game.Schedule.applyDeferred(),
  HandleForgePurchases,
  Game.Schedule.applyStateTransitions(),
  AdvanceTime,
  Game.Schedule.when(
    [isPlaying],
    SnapshotPrevTransforms,
    StepPlayerInputAndMovement,
    StepPlayerInteract,
    StepEnemyAI,
    Game.Schedule.applyDeferred(),
    StepProjectiles,
    ResolveCombatHits,
    ApplyZoneTransition,
    Game.Schedule.applyDeferred(),
  ),
  Game.Schedule.applyStateTransitions(),
);

export interface MakeSimulationOptions {
  readonly debug?: Debug.Enabled;
  readonly seed?: number;
  readonly controls?: InputCapture.SourceOf<ReturnType<typeof makeControls>>;
  readonly audio?: AudioService;
}

export function makeBaseResources(seed = DEFAULT_SEED) {
  return {
    Time: Clock.start(STEP),
    Rng: Random.seed(seed),
    Tuning: DEFAULT_TUNING,
    WorldProgress: initialWorldProgress(0),
    ToastState: initialToastState(),
    PointerHold: initialPointerHold(),
    Input: makeIdleControlsSnapshot(),
  };
}

export function makeBaseMachines() {
  return Game.Runtime.machines(Game.Runtime.machine(GameFlow, { _tag: 'Title' }));
}

export function makeSimulation(options: MakeSimulationOptions = {}) {
  const controlsSource = options.controls ?? makeScriptedControls();
  const audioService = options.audio ?? createNoopAudioService();
  const seed = options.seed ?? DEFAULT_SEED;

  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(ControlsInput, controlsSource),
      Game.Runtime.service(AudioServiceDesc, audioService),
    ),
    resources: makeBaseResources(seed),
    machines: makeBaseMachines(),
    saves: Snapshot.migrations(SAVE_FINGERPRINT),
    debug: options.debug,
  });
  if (!made.ok) {
    throw new Error('Failed to create Emberkeep ECS runtime');
  }
  return made.value;
}

export type GameRuntime = ReturnType<typeof makeSimulation>;
