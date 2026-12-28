import {
  BrowserHostClock,
  BrowserTickSource,
  Debug,
  Events,
  FixedLoop,
  Gamepad,
  Inspector,
  Keyboard,
  Result,
  Snapshot,
} from 'brought/core';
import { defineGameConfig, type BroughtGameConfig } from 'brought';
import gameConfigJson from '../brought.config.json' with { type: 'json' };
import {
  AimActionIntent,
  AudioServiceDesc,
  ControlsInput,
  DEFAULT_SEED,
  FeedbackEvent,
  Game,
  InspectViewState,
  keyBindings,
  makeBaseMachines,
  makeBaseResources,
  makeControls,
  padBindings,
  SAVE_FINGERPRINT,
  setup,
  STEP,
  UiIntent,
  update,
  type AimActionPayload,
  type EmberkeepViewState,
  type UiIntentPayload,
} from './sim/index.ts';
import {
  ActorNodes,
  AtlasService,
  createGameView,
  ProjectileNodes,
  RenderClock,
  renderSchedule,
} from './view/index.ts';

declare global {
  interface Window {
    __EMBERKEEP__?: {
      readonly backend: 'webgpu' | 'webgl';
      readonly getState: () => EmberkeepViewState | null;
    };
  }
}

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

  const pendingAim: AimActionPayload[] = [];
  const pendingUi: UiIntentPayload[] = [];

  const view = await createGameView({
    container,
    config,
    onAimAction: (payload) => {
      pendingAim.push(payload);
    },
    onUiIntent: (payload) => {
      pendingUi.push(payload);
    },
  });

  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(ControlsInput, controls),
      Game.Runtime.service(AudioServiceDesc, view.services.audio),
      Game.Runtime.service(ActorNodes, view.services.actorRegistry),
      Game.Runtime.service(ProjectileNodes, view.services.projectileRegistry),
      Game.Runtime.service(RenderClock, view.services.renderClock),
      Game.Runtime.service(AtlasService, view.services.atlas),
    ),
    resources: makeBaseResources(DEFAULT_SEED),
    machines: makeBaseMachines(),
    saves: Snapshot.migrations(SAVE_FINGERPRINT),
    debug: import.meta.env.DEV
      ? Debug.enable({ hostClock: BrowserHostClock.make(window) })
      : undefined,
  });
  if (!made.ok) {
    throw new Error('Failed to create Emberkeep runtime');
  }
  const runtime = made.value;
  const feedbackReader = Events.reader(runtime, FeedbackEvent);

  const initialized = runtime.tick(setup);
  if (!initialized.ok) {
    throw new Error('Failed to run setup schedule');
  }

  let latestState: EmberkeepViewState | null = null;
  window.__EMBERKEEP__ = {
    backend: view.backend,
    getState: () => latestState,
  };

  const flushIntents = () => {
    while (pendingUi.length > 0) {
      Events.send(runtime, UiIntent, pendingUi.shift()!);
    }
    while (pendingAim.length > 0) {
      Events.send(runtime, AimActionIntent, pendingAim.shift()!);
    }
  };

  const renderOnce = (alpha: number, dtSec: number) => {
    view.services.renderClock.alpha = alpha;
    const synced = runtime.tick(renderSchedule);
    if (!synced.ok) {
      console.error('Render sync failed:', synced.error);
    }
    const state = Inspector.run(runtime, InspectViewState);
    latestState = state;
    const feedbackEvents = feedbackReader.take();
    view.render(state, feedbackEvents, dtSec);
  };

  renderOnce(0, 0);

  let lastFrameMs = performance.now();

  const started = FixedLoop.start({
    source: BrowserTickSource.make(window),
    step: STEP,
    maxFrameSeconds: 0.25,
    maxStepsPerFrame: 5,
    update: () => {
      // Sparing host-only hit-stop on parry / boss kill (never mutates sim determinism)
      if (view.consumeHitStopFrame()) {
        return Result.success(undefined);
      }
      flushIntents();
      return runtime.tick(update);
    },
    render: (frame) => {
      const now = performance.now();
      const dtSec = Math.min(0.1, Math.max(0, (now - lastFrameMs) / 1000));
      lastFrameMs = now;
      renderOnce(frame.alpha, dtSec);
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
    void view.dispose();
  });
}

void bootstrap();
