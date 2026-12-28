import { FixedLoop } from '@typeonce/ritmo';
import { BrowserTickSource } from '@typeonce/ritmo-browser';
import { type BroughtGameConfig, defineGameConfig } from 'brought';
import gameConfigJson from '../brought.config.json';
import tuningJson from './data/tuning.json';
import { STEP } from './sim/index.ts';
import { createGameView } from './view/index.ts';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Missing #app root element');
  }

  const config = defineGameConfig(gameConfigJson as unknown as BroughtGameConfig);
  const view = await createGameView(container, config, tuningJson);
  view.render(0);

  let lastTimeMs = performance.now();
  const started = FixedLoop.start({
    source: BrowserTickSource.make(window),
    step: STEP,
    maxFrameSeconds: 0.25,
    maxStepsPerFrame: 5,
    update: () => view.tickSimulation(),
    render: () => {
      const nowMs = performance.now();
      const dtSeconds = Math.min(0.1, Math.max(0, (nowMs - lastTimeMs) / 1000));
      lastTimeMs = nowMs;
      view.render(dtSeconds);
    },
    onFailure: (failure) => {
      console.error('Simulation tick failed:', failure);
    },
  });
  if (!started.ok) {
    view.dispose();
    throw new Error('Failed to start Brought fixed-step loop');
  }
  const loop = started.value;

  window.addEventListener('beforeunload', () => {
    loop.stop();
    view.dispose();
  });
}

void bootstrap();
