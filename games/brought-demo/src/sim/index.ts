import { Clock, Random, Snapshot, type Debug, type InputCapture } from 'brought';
import { createAnalyticArenaCollider, type ArenaPhysicsCollider } from './arenaPhysics.ts';
import { DEFAULT_RNG_SEED, WAVE_BASE_TARGET_KILLS } from './constants.ts';
import {
  createIdleAimSnapshot,
  createIdleKeyboardSnapshot,
  createScriptedAim,
  createScriptedKeyboard,
  type PrismAimSnapshot,
  type PrismKeyboardDevice,
} from './controls.ts';
import {
  AimInput,
  ArenaCollider,
  CLOCK,
  ControlsInput,
  Game,
  GameFlow,
  STEP,
} from './schema.ts';

export * from './constants.ts';
export * from './controls.ts';
export * from './arenaPhysics.ts';
export * from './schema.ts';
export * from './systems.ts';

// Pinned schema fingerprint validated by `ritmo-devtools lint src/lint.ts` & Snapshot tests.
export const SAVE_FINGERPRINT = '13cdf395c00255bb' as const;

export function createInitialResources(seed: number = DEFAULT_RNG_SEED) {
  const start = CLOCK.start();
  return {
    Time: start,
    Rng: Random.seed(seed),
    ArenaState: {
      score: 0,
      highScore: 0,
      wave: 1,
      waveKills: 0,
      waveTargetKills: WAVE_BASE_TARGET_KILLS,
      shardsCollected: 0,
      totalKills: 0,
      nextSpawnAt: Clock.deadline(start, Clock.duration(STEP, 1.2)),
      combo: 0,
      comboExpiresAt: null,
    },
    Input: createIdleKeyboardSnapshot(),
    Aim: createIdleAimSnapshot(),
  };
}

export function createInitialMachines() {
  return Game.Runtime.machines(Game.Runtime.machine(GameFlow, { _tag: 'Playing' }));
}

export interface MakeSimulationOptions {
  readonly controls?: InputCapture.SourceOf<PrismKeyboardDevice>;
  readonly aim?: InputCapture.Source<PrismAimSnapshot>;
  readonly collider?: ArenaPhysicsCollider;
  readonly seed?: number;
  readonly debug?: Debug.Enabled;
}

export function makeSimulation(options: MakeSimulationOptions = {}) {
  const controls = options.controls ?? createScriptedKeyboard([]);
  const aim = options.aim ?? createScriptedAim([]);
  const collider = options.collider ?? createAnalyticArenaCollider();

  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(ControlsInput, controls),
      Game.Runtime.service(AimInput, aim),
      Game.Runtime.service(ArenaCollider, collider),
    ),
    resources: createInitialResources(options.seed),
    machines: createInitialMachines(),
    saves: Snapshot.migrations(SAVE_FINGERPRINT),
    debug: options.debug,
  });

  if (!made.ok) {
    throw new Error(`Failed to create Prism Orbit simulation runtime: ${JSON.stringify(made.error)}`);
  }

  return made.value;
}

export type GameRuntime = ReturnType<typeof makeSimulation>;
