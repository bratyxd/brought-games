import { Debug, HostClock } from 'brought/core';
import {
  AimActionIntent,
  FeedbackEvent,
  UiIntent,
  makeSimulation,
  setup,
  update,
} from './sim/index.ts';

export const lintTarget = () => ({
  runtime: makeSimulation({
    debug: Debug.enable({ hostClock: HostClock.test() }),
  }),
  schedules: { setup, update },
  hostEvents: [UiIntent, AimActionIntent],
  hostReads: [FeedbackEvent],
});
