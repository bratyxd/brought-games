import { Debug, FixedLoop } from '@typeonce/ritmo';
import { BrowserHostClock, BrowserTickSource, Keyboard } from '@typeonce/ritmo-browser';
import { type BroughtGameConfig, defineGameConfig } from 'brought';
import gameConfigJson from '../brought.config.json';
import tuningJson from './data/tuning.json';
import { KEY_BINDINGS, makeSimulation, setup, STEP, update } from './sim/index.ts';
import { createGameView } from './view/index.ts';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Missing #app root element');
  }

  const config = defineGameConfig(gameConfigJson as unknown as BroughtGameConfig);
  const keyboard = Keyboard.actions(window, KEY_BINDINGS);
  const runtime = makeSimulation({
    tuning: tuningJson,
    keyboard,
    debug: import.meta.env.DEV
      ? Debug.enable({ hostClock: BrowserHostClock.make(window) })
      : undefined,
  });

  const initialized = runtime.tick(setup);
  if (!initialized.ok) {
    throw new Error('Failed to run setup schedule');
  }

  const view = await createGameView(container, config);
  view.sync(runtime);

  const started = FixedLoop.start({
    source: BrowserTickSource.make(window),
    step: STEP,
    maxFrameSeconds: 0.25,
    maxStepsPerFrame: 5,
    update: () => runtime.tick(update),
    render: () => {
      view.sync(runtime);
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
    keyboard.dispose();
    view.dispose();
  });
}

void bootstrap();
