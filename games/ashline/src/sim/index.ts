import {
  Clock,
  Random,
  Snapshot,
  createNoopAudioService,
  type AudioService,
  type Debug,
  type InputCapture,
} from 'brought/core';
import type * as Runtime from '@typeonce/ritmo/Runtime';
import { DEFAULT_FRONTIER, DEFAULT_TUNING } from './data.ts';
import {
  makeControls,
  makeIdleInput,
  makeScriptedControls,
} from './controls.ts';
import {
  createEmptyOccupancy,
  createIdlePointerAim,
  createInitialCampaignState,
  createInitialTrainState,
} from './helpers.ts';
import {
  AudioServiceDesc,
  ControlsInput,
  Game,
  GameFlow,
  STEP,
  isRunning,
} from './schema.ts';
import { StepBotAI } from './systems/bots.ts';
import { StepProjectilesAndHits, StepRaiders } from './systems/combat.ts';
import { HandleRallyOrders, StepPlayerControl } from './systems/crew.ts';
import { AdvanceTime, CaptureInput, HandleFlowAndIntents, InitCampaign } from './systems/flow.ts';
import { SnapshotPrevTransforms, StepTrainPropulsionAndBoiler } from './systems/train.ts';
import { StepCrisesAndCrewSync, StepSpawners, StepTrackAndHarpoon } from './systems/world.ts';

export * from '../data/schemas.ts';
export * from './controls.ts';
export * from './data.ts';
export * from './helpers.ts';
export * from './inspector.ts';
export * from './schema.ts';
export * from './systems/bots.ts';
export * from './systems/combat.ts';
export * from './systems/crew.ts';
export * from './systems/flow.ts';
export * from './systems/train.ts';
export * from './systems/weapons.ts';
export * from './systems/world.ts';

export const SAVE_FINGERPRINT = 'bb4a1edb3fb2f022' as const;

export const setup = Game.Schedule(InitCampaign, Game.Schedule.applyDeferred());

export const update = Game.Schedule(
  CaptureInput,
  HandleFlowAndIntents,
  Game.Schedule.applyDeferred(),
  Game.Schedule.applyStateTransitions(),
  AdvanceTime,
  Game.Schedule.when(
    [isRunning],
    SnapshotPrevTransforms,
    HandleRallyOrders,
    StepPlayerControl,
    StepBotAI,
    StepTrainPropulsionAndBoiler,
    StepSpawners,
    Game.Schedule.applyDeferred(),
    StepTrackAndHarpoon,
    StepRaiders,
    Game.Schedule.applyDeferred(),
    StepProjectilesAndHits,
    StepCrisesAndCrewSync,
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

export function makeInitialRuntimeConfig(options: Pick<MakeSimulationOptions, 'seed' | 'debug'> = {}) {
  const startTime = Clock.start(STEP);
  const initialCampaign = createInitialCampaignState(DEFAULT_TUNING, DEFAULT_FRONTIER);
  const initialTrain = createInitialTrainState(
    DEFAULT_TUNING,
    DEFAULT_FRONTIER,
    initialCampaign.selectedLegId,
    initialCampaign.upgrades,
    startTime,
  );
  return {
    resources: {
      Time: startTime,
      Rng: Random.seed(options.seed ?? 0x4a511e01),
      Tuning: DEFAULT_TUNING,
      Frontier: DEFAULT_FRONTIER,
      CampaignState: initialCampaign,
      TrainState: initialTrain,
      StationOccupancy: createEmptyOccupancy(),
      Settings: { muted: false, reducedMotion: false },
      PointerAim: createIdlePointerAim(),
      Input: makeIdleInput(),
    },
    machines: Game.Runtime.machines(Game.Runtime.machine(GameFlow, { _tag: 'Title' })),
    saves: Snapshot.migrations(SAVE_FINGERPRINT),
    debug: options.debug,
  };
}

export function makeSimulationWithServices<const Services extends Runtime.RuntimeServices>(
  services: Services,
  options: Pick<MakeSimulationOptions, 'seed' | 'debug'> = {},
) {
  const config = makeInitialRuntimeConfig(options);
  const made = Game.Runtime.make({
    services,
    resources: config.resources,
    machines: config.machines,
    saves: config.saves,
    debug: config.debug,
  });

  if (!made.ok) {
    throw new Error('Failed to create Ashline ECS runtime');
  }
  return made.value;
}

export function makeSimulation(options: MakeSimulationOptions = {}) {
  const controls = options.controls ?? makeScriptedControls();
  const audio = options.audio ?? createNoopAudioService();
  return makeSimulationWithServices(
    Game.Runtime.services(
      Game.Runtime.service(ControlsInput, controls),
      Game.Runtime.service(AudioServiceDesc, audio),
    ),
    options,
  );
}

export type GameRuntime = ReturnType<typeof makeSimulation>;
