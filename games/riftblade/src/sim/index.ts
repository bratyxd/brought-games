import {
  createNoopAudioService,
  Snapshot,
  type AudioService,
  type Debug,
  type InputCapture,
} from 'brought/core';
import {
  Audio,
  bindGame,
  ControlsInput,
  createGameClock,
  createIdleControlsSnapshot,
  DEFAULT_TARGET_FPS,
  type GameClock,
  type makeControls,
} from './schema.ts';
import { createGameSystems } from './systems.ts';

export * from './schema.ts';
export * from './systems.ts';

export const SAVE_FINGERPRINT = 'b54381e9f572d03c' as const;

export function createInitialResources(clock: GameClock) {
  return {
    Time: clock.start(),
    TickCount: 0,
    Offset: { x: 0, y: 0 },
    Input: createIdleControlsSnapshot(),
  };
}

export function createSaveMigrations() {
  return Snapshot.migrations(SAVE_FINGERPRINT);
}

export interface MakeSimulationOptions {
  /** Fixed simulation tick rate in Hz (driven by `brought.config.json` `targetFps`). */
  readonly targetFps?: number;
  /** Input source service (live browser controls or scripted headless test controls). */
  readonly controls: InputCapture.SourceOf<ReturnType<typeof makeControls>>;
  /** Audio service (real `createBroughtAudioService()` in view, `createNoopAudioService()` in tests). */
  readonly audio?: AudioService;
  /** Dev/test debug instrumentation handle (omit in production builds). */
  readonly debug?: Debug.Enabled;
}

export function createSimulation(options: MakeSimulationOptions) {
  const clock = createGameClock(options.targetFps ?? DEFAULT_TARGET_FPS);
  const Game = bindGame(clock);
  const { setup, update, InspectViewState } = createGameSystems(Game, clock);

  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(ControlsInput, options.controls),
      Game.Runtime.service(Audio, options.audio ?? createNoopAudioService()),
    ),
    resources: createInitialResources(clock),
    saves: createSaveMigrations(),
    debug: options.debug,
  });

  if (!made.ok) {
    throw new Error('Failed to create Brought ECS runtime');
  }

  return {
    clock,
    Game,
    runtime: made.value,
    setup,
    update,
    InspectViewState,
  };
}

export type GameSimulation = ReturnType<typeof createSimulation>;
