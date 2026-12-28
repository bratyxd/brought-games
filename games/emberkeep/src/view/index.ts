import type { NodeRegistry } from 'brought/core';
import { createBroughtRenderer, PIXI, type Container } from 'brought/render';
import type { BroughtGameConfig } from 'brought';
import type {
  AimActionPayload,
  EmberkeepViewState,
  FeedbackPayload,
  UiIntentPayload,
} from '../sim/index.ts';
import { loadEmberkeepAtlas, PIXEL_BITMAP_FONT, type EmberkeepAtlas } from './assets.ts';
import {
  ActorNodes,
  AtlasService,
  createWorldView,
  ProjectileNodes,
  RenderClock,
  renderSchedule,
} from './worldView.ts';
import { ZONE_TITLES } from './wording.ts';

export { ActorNodes, AtlasService, ProjectileNodes, RenderClock, renderSchedule };

export interface EmberkeepViewServices {
  readonly actorRegistry: NodeRegistry.HierarchicalNodeRegistry<Container>;
  readonly projectileRegistry: NodeRegistry.HierarchicalNodeRegistry<Container>;
  readonly renderClock: { alpha: number };
  readonly atlas: EmberkeepAtlas;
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
  render(
    state: EmberkeepViewState,
    feedbackEvents: ReadonlyArray<{ readonly value: FeedbackPayload }>,
    dtSec: number,
  ): void;
  dispose(): Promise<void>;
}

export async function createGameView(options: CreateGameViewOptions): Promise<GameViewHandle> {
  const { container, config, onAimAction } = options;

  const renderer = await createBroughtRenderer({
    ...config.renderer,
    mount: container,
    resizeTo: container,
    enable3D: false,
  });

  const atlas = await loadEmberkeepAtlas();

  const worldView = createWorldView({
    world2d: renderer.world2d,
    canvas: renderer.app.canvas,
    atlas,
    onAimAction,
    onFirstUserGesture: () => {
      // Wired to hybrid audio unlock in Feature 9
    },
  });

  worldView.resize(renderer.app.screen.width, renderer.app.screen.height);

  // Temporary compact status bar (replaced by full responsive HUD + Forge UI in Feature 9)
  const statusText = new PIXI.BitmapText({
    text: 'Emberkeep',
    style: {
      fontFamily: PIXEL_BITMAP_FONT,
      fontSize: 16,
      fill: 0xead4aa,
    },
  });
  statusText.position.set(16, 12);
  renderer.hudLayer.addChild(statusText);

  const onResize = (width: number, height: number) => {
    worldView.resize(width, height);
  };
  renderer.app.renderer.on('resize', onResize);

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
    },
    render(state, feedbackEvents, dtSec): void {
      for (const record of feedbackEvents) {
        const ev = record.value;
        if (ev._tag === 'zone_changed') {
          worldView.triggerZoneCurtain();
        } else if (ev._tag === 'shield_parry') {
          worldView.triggerParryPulse(ev.x, ev.y);
        }
      }
      worldView.update(state, dtSec);
      statusText.text = `${ZONE_TITLES[state.zoneId]} | HP ${state.player.hp}/${state.player.maxHp} | LV ${state.player.level} | GOLD ${state.player.gold}`;
      renderer.renderFrame();
    },
    async dispose(): Promise<void> {
      resizeObserver.disconnect();
      renderer.app.renderer.off('resize', onResize);
      worldView.dispose();
      renderer.dispose();
      await atlas.unload();
    },
  };
}
