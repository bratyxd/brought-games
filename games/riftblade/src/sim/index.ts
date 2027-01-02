import {
  createNoopAudioService,
  Random,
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
  gameClock,
  uiClock,
  type makeControls,
} from './schema.ts';
import { createGameSystems } from './systems.ts';
import { GAME_TUNING, type GameTuning } from './tuning.ts';

export * from './arena.ts';
export * from './combat.ts';
export * from './enemies.ts';
export * from './events.ts';
export * from './progression.ts';
export * from './schema.ts';
export * from './systems.ts';
export * from './tuning.ts';

export const SAVE_FINGERPRINT = '4ca86d1175587990' as const;
export const DEFAULT_RUN_SEED = 0x52494654 as const;

export function createInitialResources(
  seed: number = DEFAULT_RUN_SEED,
  tuning: GameTuning = GAME_TUNING,
) {
  return {
    Time: gameClock.start(),
    UiTime: uiClock.start(),
    TickCount: 0,
    Rng: Random.seed(seed),
    Tuning: tuning,
    Director: {
      currentZone: 'causeway' as const,
      highestZoneUnlocked: 'causeway' as const,
      waveIndex: 0,
      zone0Cleared: false,
      zone1Cleared: false,
      zone2Cleared: false,
      chronoUntil: null,
      chronoDurationSteps: Math.max(1, Math.round(tuning.chrono.durationSec * gameClock.hz)),
      chronoTriggerCount: 0,
      kills: 0,
      poiseBreaks: 0,
      executions: 0,
      riftRuptures: 0,
      damageDealt: 0,
      damageTaken: 0,
      runStartStep: 0,
      runEndStep: null,
      activeShrineZone: null,
      shrineChoices: [],
      bossActive: false,
      bossPhase: 1 as const,
      bossSummonedAdds: false,
      playerAimX: 0,
      playerAimZ: -1,
      aimMode: 'keyboard' as const,
      lastInputDevice: null,
    },
    Input: createIdleControlsSnapshot(),
  };
}

export function createSaveMigrations() {
  return Snapshot.migrations(SAVE_FINGERPRINT);
}

export interface MakeSimulationOptions {
  /** Fixed simulation tick rate in Hz (locked to 60 Hz). */
  readonly targetFps?: number;
  /** Deterministic PRNG seed for runs and headless tests. */
  readonly seed?: number;
  /** Optional tuning override for tests. */
  readonly tuning?: GameTuning;
  /** Initial GameFlow state (`'Title'` by default; tests may pass `'Playing'`). */
  readonly initialFlow?: 'Title' | 'Playing';
  /** Input source service (live browser controls or scripted headless test controls). */
  readonly controls: InputCapture.SourceOf<ReturnType<typeof makeControls>>;
  /** Audio service (real `createBroughtAudioService()` in view, `createNoopAudioService()` in tests). */
  readonly audio?: AudioService;
  /** Dev/test debug instrumentation handle (omit in production builds). */
  readonly debug?: Debug.Enabled;
}

export function createSimulation(options: MakeSimulationOptions) {
  const clock = createGameClock();
  const { Game, GameFlow } = bindGame();
  const { setup, update, InspectViewState } = createGameSystems(Game, GameFlow);

  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(ControlsInput, options.controls),
      Game.Runtime.service(Audio, options.audio ?? createNoopAudioService()),
    ),
    resources: createInitialResources(options.seed ?? DEFAULT_RUN_SEED, options.tuning ?? GAME_TUNING),
    machines: Game.Runtime.machines(
      Game.Runtime.machine(GameFlow, { _tag: options.initialFlow ?? 'Title' }),
    ),
    saves: createSaveMigrations(),
    debug: options.debug,
  });

  if (!made.ok) {
    throw new Error('Failed to create Brought ECS runtime');
  }

  return {
    clock,
    targetFps: options.targetFps ?? DEFAULT_TARGET_FPS,
    Game,
    GameFlow,
    runtime: made.value,
    setup,
    update,
    InspectViewState,
  };
}

export type GameSimulation = ReturnType<typeof createSimulation>;
