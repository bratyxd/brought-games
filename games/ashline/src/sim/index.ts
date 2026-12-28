import { Clock, type Debug, Snapshot } from '@typeonce/ritmo';
import { Game, STEP } from './schema.ts';

export * from './schema.ts';
export * from './systems.ts';

export const SAVE_FINGERPRINT = 'ea7bf54e9c8dc61f' as const;

export interface MakeSimulationOptions {
  readonly debug?: Debug.Enabled;
}

export function makeSimulation(options: MakeSimulationOptions = {}) {
  const made = Game.Runtime.make({
    services: Game.Runtime.services(),
    resources: {
      Time: Clock.start(STEP),
      TickCount: 0,
    },
    saves: Snapshot.migrations(SAVE_FINGERPRINT),
    debug: options.debug,
  });
  if (!made.ok) {
    throw new Error('Failed to create Brought ECS runtime');
  }
  return made.value;
}

export type GameRuntime = ReturnType<typeof makeSimulation>;
