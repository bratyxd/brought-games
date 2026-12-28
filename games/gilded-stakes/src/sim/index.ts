import { Clock, type Debug, Random, Snapshot } from '@typeonce/ritmo';
import { type InputCapture, Keyboard } from '@typeonce/ritmo-browser';
import { KEY_BINDINGS, type KeyBindings, KeyboardInput } from './controls.ts';
import { initialMatchState, initialTurnState } from './rules.ts';
import { Game, GameFlow, STEP, TurnPhase } from './schema.ts';
import { type TuningData, tuningSchema } from './tuning.ts';

export * from './ai.ts';
export * from './controls.ts';
export * from './rules.ts';
export * from './schema.ts';
export * from './systems.ts';
export * from './tuning.ts';

export const SAVE_FINGERPRINT = '4691bb9ef4633070' as const;

export function createInitialResources(tuningInput: TuningData, seed?: number) {
  const tuning = tuningSchema.parse(tuningInput);
  return {
    Time: Clock.start(STEP),
    Rng: Random.seed(seed ?? tuning.defaultSeed),
    Tuning: tuning,
    MatchState: initialMatchState(tuning, 1),
    TurnState: initialTurnState('player', 1),
    Input: Keyboard.idle(KEY_BINDINGS),
  };
}

export function createInitialMachines() {
  return Game.Runtime.machines(
    Game.Runtime.machine(GameFlow, { _tag: 'Title' }),
    Game.Runtime.machine(TurnPhase, { _tag: 'ReadyToRoll' }),
  );
}

export interface MakeSimulationOptions {
  readonly tuning: TuningData;
  readonly seed?: number;
  readonly keyboard?: InputCapture.SourceOf<Keyboard.Actions<KeyBindings>>;
  readonly debug?: Debug.Enabled;
}

export function makeSimulation(options: MakeSimulationOptions) {
  const keyboard = options.keyboard ?? Keyboard.scripted(KEY_BINDINGS, []);
  const made = Game.Runtime.make({
    services: Game.Runtime.services(Game.Runtime.service(KeyboardInput, keyboard)),
    resources: createInitialResources(options.tuning, options.seed),
    machines: createInitialMachines(),
    saves: Snapshot.migrations(SAVE_FINGERPRINT),
    debug: options.debug,
  });
  if (!made.ok) {
    throw new Error('Failed to create Gilded Stakes ECS runtime');
  }
  return made.value;
}

export type GameRuntime = ReturnType<typeof makeSimulation>;
