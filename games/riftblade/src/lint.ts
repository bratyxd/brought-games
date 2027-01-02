import {
  createNoopAudioService,
  Debug,
  defineGameConfig,
  Gamepad,
  HostClock,
  Keyboard,
  Pointer,
  type BroughtGameConfig,
} from 'brought/core';
import {
  CombatFeedbackEvent,
  HostIntentEvent,
  SimLogEventDescriptor,
  createSimulation,
  keyBindings,
  makeControls,
  padBindings,
  pointerBindings,
} from './sim/index.ts';

export const lintTarget = async () => {
  const configMod = (await import('../brought.config.json', {
    with: { type: 'json' },
  })) as { readonly default: BroughtGameConfig };
  const config = defineGameConfig(configMod.default);

  const sim = createSimulation({
    targetFps: config.targetFps,
    controls: makeControls({
      keyboard: Keyboard.scripted(keyBindings, []),
      pointer: Pointer.scripted(pointerBindings, []),
      gamepad: Gamepad.scripted(padBindings, []),
    }),
    audio: createNoopAudioService(),
    debug: Debug.enable({ hostClock: HostClock.test() }),
  });

  const { createRenderSchedule } = await import('./view/render.ts');
  const render = createRenderSchedule(sim.Game);

  return {
    runtime: sim.runtime,
    schedules: { setup: sim.setup, update: sim.update },
    describe: { render },
    hostEvents: [HostIntentEvent],
    hostReads: [CombatFeedbackEvent, SimLogEventDescriptor],
  };
};
