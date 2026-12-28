import { Debug, FixedLoop } from '@typeonce/ritmo';
import { BrowserHostClock, BrowserTickSource, Gamepad, Keyboard } from '@typeonce/ritmo-browser';
import { defineGameConfig, type BroughtGameConfig } from 'brought';
import gameConfigJson from '../brought.config.json';
import {
  keyBindings,
  makeControls,
  makeSimulation,
  padBindings,
  setup,
  STEP,
  update,
} from './sim/index.ts';
import { createGameView } from './view/index.ts';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Missing #app root element');
  }

  const config = defineGameConfig(gameConfigJson as unknown as BroughtGameConfig);
  const controls = makeControls({
    keyboard: Keyboard.actions(window, keyBindings),
    gamepad: Gamepad.actions(window, padBindings),
  });

  const runtime = makeSimulation({
    controls,
    debug: import.meta.env.DEV
      ? Debug.enable({ hostClock: BrowserHostClock.make(window) })
      : undefined,
  });

  const initialized = runtime.tick(setup);
  if (!initialized.ok) {
    throw new Error('Failed to run setup schedule');
  }

  const view = await createGameView(container, config);
  view.sync(runtime, 0);

  const started = FixedLoop.start({
    source: BrowserTickSource.make(window),
    step: STEP,
    maxFrameSeconds: 0.25,
    maxStepsPerFrame: 5,
    update: () => runtime.tick(update),
    render: (frame) => {
      view.sync(runtime, frame.alpha);
    },
    onFailure: (failure) => {
      console.error('Simulation tick failed:', failure);
    },
  });
  if (!started.ok) {
    throw new Error('Failed to start Brought fixed-step loop');
  }
  const loop = started.value;

  window.addEventListener('beforeunload', () => {
    loop.stop();
    controls.dispose();
    view.dispose();
  });
}

void bootstrap();
