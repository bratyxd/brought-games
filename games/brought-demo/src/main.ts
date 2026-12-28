import { Debug, FixedLoop, defineGameConfig, type BroughtGameConfig } from 'brought';
import { BrowserHostClock, BrowserTickSource, Keyboard } from '@typeonce/ritmo-browser';
import { initPhysics3D } from 'brought/physics3d';
import gameConfigJson from '../brought.config.json';
import {
  STEP,
  createRapierArenaCollider,
  prismKeyBindings,
  setup,
  update,
} from './sim/index.ts';
import { createBrowserRuntime, createPrismView } from './view/index.ts';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Missing #app root element');
  }

  const config = defineGameConfig(gameConfigJson as unknown as BroughtGameConfig);

  // Initialize inline-WASM Rapier3D physics once before building the arena collider.
  await initPhysics3D();
  const collider = createRapierArenaCollider();
  const keyboard = Keyboard.actions(window, prismKeyBindings);
  const view = await createPrismView(container, config);

  const runtime = createBrowserRuntime({
    controls: keyboard,
    aim: view.aimInput,
    collider,
    viewServices: view.services,
    debug: import.meta.env.DEV
      ? Debug.enable({ hostClock: BrowserHostClock.make(window) })
      : undefined,
  });

  view.attachRuntime(runtime);

  const initialized = runtime.tick(setup);
  if (!initialized.ok) {
    throw new Error(`Failed to run Prism Orbit setup schedule: ${JSON.stringify(initialized.error)}`);
  }

  view.renderFrame();

  const started = FixedLoop.start({
    source: BrowserTickSource.make(window),
    step: STEP,
    maxFrameSeconds: 0.25,
    maxStepsPerFrame: 5,
    update: () => runtime.tick(update),
    render: (frame) => {
      view.renderFrame(frame);
    },
    onFailure: (failure) => {
      console.error('Prism Orbit simulation tick failed:', failure);
    },
  });

  if (!started.ok) {
    throw new Error(`Failed to start Brought fixed-step loop: ${JSON.stringify(started.error)}`);
  }
  const loop = started.value;

  window.addEventListener('beforeunload', () => {
    loop.stop();
    keyboard.dispose();
    view.dispose();
    collider.dispose();
  });
}

void bootstrap();
