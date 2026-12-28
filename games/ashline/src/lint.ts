import { Debug, HostClock } from '@typeonce/ritmo';
import { createNoopAudioService } from 'brought/core';
import {
  FeedbackEvent,
  UiIntent,
  makeScriptedControls,
  makeSimulation,
  setup,
  update,
} from './sim/index.ts';

export const lintTarget = () => ({
  runtime: makeSimulation({
    debug: Debug.enable({ hostClock: HostClock.test() }),
    controls: makeScriptedControls(),
    audio: createNoopAudioService(),
  }),
  schedules: { setup, update },
  hostEvents: [UiIntent],
  hostReads: [FeedbackEvent],
});
