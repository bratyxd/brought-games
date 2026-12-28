import { Debug, HostClock } from '@typeonce/ritmo';
import { makeSimulation, setup, update } from './sim/index.ts';

export const lintTarget = () => ({
  runtime: makeSimulation({
    debug: Debug.enable({ hostClock: HostClock.test() }),
  }),
  schedules: { setup, update },
});
