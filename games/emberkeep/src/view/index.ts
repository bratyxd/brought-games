import type { AudioService, NodeRegistry } from 'brought/core';
import { createBroughtRenderer, type Container } from 'brought/render';
import type { BroughtGameConfig } from 'brought';
import type {
  AimActionPayload,
  EmberkeepViewState,
  FeedbackPayload,
  UiIntentPayload,
} from '../sim/index.ts';
import { loadEmberkeepAtlas, type EmberkeepAtlas } from './assets.ts';
import { createEmberkeepAudio } from './audio.ts';
import { createFxView } from './fxView.ts';
import { createHudView } from './hudView.ts';
import {
  ActorNodes,
  AtlasService,
  createWorldView,
  ProjectileNodes,
  RenderClock,
  renderSchedule,
} from './worldView.ts';

export { ActorNodes, AtlasService, ProjectileNodes, RenderClock, renderSchedule };

export interface EmberkeepViewServices {
  readonly actorRegistry: NodeRegistry.HierarchicalNodeRegistry<Container>;
  readonly projectileRegistry: NodeRegistry.HierarchicalNodeRegistry<Container>;
  readonly renderClock: { alpha: number };
  readonly atlas: EmberkeepAtlas;
  readonly audio: AudioService;
}

export interface CreateGameViewOptions {
  readonly container: HTMLElement;
  readonly config: BroughtGameConfig;
  readonly onAimAction: (payload: AimActionPayload) => void;
  readonly onUiIntent: (payload: UiIntentPayload) => void;
}

export interface GameViewHandle {
  readonly backend: 'webgpu' | 'webgl';
  readonly services: EmberkeepViewServices;
  readonly canvas: HTMLCanvasElement;
  consumeHitStopFrame(): boolean;
  render(
    state: EmberkeepViewState,
    feedbackEvents: ReadonlyArray<{ readonly value: FeedbackPayload }>,
    dtSec: number,
  ): void;
  dispose(): Promise<void>;
}

export async function createGameView(options: CreateGameViewOptions): Promise<GameViewHandle> {
  const { container, config, onAimAction, onUiIntent } = options;

  const renderer = await createBroughtRenderer({
    ...config.renderer,
    mount: container,
    resizeTo: container,
    enable3D: false,
  });

  const atlas = await loadEmberkeepAtlas();
  const audio = createEmberkeepAudio();
  // Preload CC0 music asynchronously (never blocks boot or crashes headless)
  void audio.preload();

  let reducedMotion = false;
  let lastZoneId: EmberkeepViewState['zoneId'] = 'village';

  const onFirstUserGesture = () => {
    audio.unlockAndStartMusic(lastZoneId);
  };

  const worldView = createWorldView({
    world2d: renderer.world2d,
    canvas: renderer.app.canvas,
    atlas,
    onAimAction,
    onFirstUserGesture,
  });

  const fxView = createFxView(worldView.fxLayer, atlas);

  const hudView = createHudView({
    hudLayer: renderer.hudLayer,
    atlas,
    onUiIntent,
    onFirstUserGesture,
  });

  const applyResize = (w: number, h: number) => {
    worldView.resize(w, h);
    hudView.resize(w, h);
  };
  applyResize(renderer.app.screen.width, renderer.app.screen.height);

  renderer.app.renderer.on('resize', applyResize);

  const resizeObserver = new ResizeObserver(() => {
    renderer.app.queueResize();
  });
  resizeObserver.observe(container);

  return {
    backend: renderer.backend,
    canvas: renderer.app.canvas,
    services: {
      actorRegistry: worldView.actorRegistry,
      projectileRegistry: worldView.projectileRegistry,
      renderClock: worldView.renderClock,
      atlas,
      audio: audio.service,
    },
    consumeHitStopFrame(): boolean {
      return fxView.consumeHitStopFrame();
    },
    render(state, feedbackEvents, dtSec): void {
      lastZoneId = state.zoneId;

      // Leaving Title via keyboard (Enter/Space) counts as a user gesture to start music
      if (state.flow.tag !== 'Title') {
        audio.unlockAndStartMusic(state.zoneId);
      }

      for (const record of feedbackEvents) {
        const ev = record.value;
        if (ev._tag === 'setting_toggled') {
          if (ev.setting === 'mute') {
            audio.toggleMute();
          } else if (ev.setting === 'reduced_motion') {
            reducedMotion = !reducedMotion;
            worldView.setReducedMotion(reducedMotion);
            fxView.setReducedMotion(reducedMotion);
          }
        }
      }

      audio.handleFeedback(feedbackEvents);
      fxView.handleFeedback(feedbackEvents, {
        onParryPulse: (x, y) => worldView.triggerParryPulse(x, y),
        onZoneCurtain: () => {
          fxView.clear();
          worldView.triggerZoneCurtain();
        },
        onTrauma: (amount) => worldView.addCameraTrauma(amount),
      });

      worldView.update(state, dtSec);
      fxView.update(dtSec);
      hudView.update(state, {
        muted: audio.isMuted(),
        reducedMotion,
      });

      renderer.renderFrame();
    },
    async dispose(): Promise<void> {
      resizeObserver.disconnect();
      renderer.app.renderer.off('resize', applyResize);
      fxView.dispose();
      hudView.dispose();
      worldView.dispose();
      audio.dispose();
      renderer.dispose();
      await atlas.unload();
    },
  };
}
