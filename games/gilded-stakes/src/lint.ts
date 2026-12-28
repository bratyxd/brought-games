import { Debug, HostClock } from '@typeonce/ritmo';
import {
  FlowIntent,
  makeSimulation,
  setup,
  SfxEvent,
  TurnEvent,
  TurnIntent,
  UiToggleEvent,
  update,
} from './sim/index.ts';

export const lintTarget = async () => {
  const { default: tuning } = await import('./data/tuning.json', { with: { type: 'json' } });
  return {
    runtime: makeSimulation({
      tuning,
      debug: Debug.enable({ hostClock: HostClock.test() }),
    }),
    schedules: { setup, update },
    hostEvents: [FlowIntent, TurnIntent],
    hostReads: [TurnEvent, SfxEvent, UiToggleEvent],
  };
};
