import { Debug, Events, FixedLoop, Inspector } from 'brought/core';
import { BrowserHostClock, BrowserTickSource, Gamepad, Keyboard } from '@typeonce/ritmo-browser';
import type { BroughtGameConfig } from 'brought';
import { createBroughtRenderer, PIXI } from 'brought/render';
import {
  AudioServiceDesc,
  ControlsInput,
  FeedbackEvent,
  Game,
  InspectViewState,
  STEP,
  UiIntent,
  keyBindings,
  makeControls,
  makeSimulationWithServices,
  padBindings,
  setup,
  update,
  type StationId,
  type ViewStateSnapshot,
} from '../sim/index.ts';
import { ATLAS_JSON_PATH } from './atlas-manifest.ts';
import { createAshlineAudio } from './audio.ts';
import { createAshlineHud } from './hud.ts';
import { createAshlineOverlays } from './overlays.ts';
import {
  peekSavedSnapshot,
  restoreSavedSnapshot,
  saveRunSnapshot,
  type SavedRunSummary,
} from './persistence.ts';
import { createAshlineWorldRenderer } from './world-renderer.ts';

export interface AshlineDebugHandle {
  readonly backend: 'webgpu' | 'webgl';
  getView(): ViewStateSnapshot;
  sendIntent(intent: Parameters<typeof Events.send<any, typeof UiIntent>>[2]): void;
}

declare global {
  interface Window {
    __ASHLINE_DEBUG__?: AshlineDebugHandle;
  }
}

export interface AshlineAppHandle {
  readonly backend: 'webgpu' | 'webgl';
  dispose(): void;
}

export async function mountAshlineGame(
  container: HTMLElement,
  config: BroughtGameConfig,
): Promise<AshlineAppHandle> {
  const renderer = await createBroughtRenderer({
    ...config.renderer,
    mount: container,
    resizeTo: container,
    enable3D: false,
  });

  const sheet = await PIXI.Assets.load<PIXI.Spritesheet>(ATLAS_JSON_PATH);
  const audio = createAshlineAudio();
  void audio.loadAll();

  const controls = makeControls({
    keyboard: Keyboard.actions(window, keyBindings),
    gamepad: Gamepad.actions(window, padBindings),
  });

  let sendUiIntent: (
    intent: Parameters<typeof Events.send<any, typeof UiIntent>>[2],
  ) => void = () => {};
  let canClickRally: (isRightClick: boolean) => boolean = () => true;

  const worldRenderer = createAshlineWorldRenderer(renderer, sheet, {
    onStationClick: (station: StationId, isRightClick: boolean) => {
      if (!canClickRally(isRightClick)) return;
      sendUiIntent({
        kind: 'rally_bot',
        botSlot: 0,
        targetKind: 'station',
        station,
      });
    },
    onCrisisClick: (entityId: number, isRightClick: boolean) => {
      if (!canClickRally(isRightClick)) return;
      sendUiIntent({
        kind: 'rally_bot',
        botSlot: 0,
        targetKind: 'crisis',
        targetEntityId: entityId,
      });
    },
    onCrewClick: (entityId: number, downed: boolean, isRightClick: boolean) => {
      if (!downed || !canClickRally(isRightClick)) return;
      sendUiIntent({
        kind: 'rally_bot',
        botSlot: 0,
        targetKind: 'revive',
        targetEntityId: entityId,
      });
    },
  });

  const runtime = makeSimulationWithServices(
    Game.Runtime.services(
      Game.Runtime.service(ControlsInput, controls),
      Game.Runtime.service(AudioServiceDesc, audio.audioService),
      ...worldRenderer.serviceEntries,
    ),
    {
      debug: import.meta.env.DEV
        ? Debug.enable({ hostClock: BrowserHostClock.make(window) })
        : undefined,
    },
  );

  sendUiIntent = (intent) => {
    Events.send(runtime, UiIntent, intent);
  };
  canClickRally = (isRightClick: boolean) => {
    if (isRightClick) return true;
    const player = Inspector.run(runtime, InspectViewState).crew.find((c) => c.isPlayer);
    return !player || player.operatingStation === null;
  };

  const initRes = runtime.tick(setup);
  if (!initRes.ok) {
    throw new Error('Failed to run Ashline setup schedule');
  }

  let savedSummary: SavedRunSummary | null = peekSavedSnapshot();

  const hud = createAshlineHud(renderer.hudLayer, {
    onRallyBot: (slot) => {
      const view = Inspector.run(runtime, InspectViewState);
      // Smart fallback: send named bot to active crisis if Fixer, else their specialty station
      if (slot === 3 && view.crises[0]) {
        sendUiIntent({
          kind: 'rally_bot',
          botSlot: 3,
          targetKind: 'crisis',
          targetEntityId: view.crises[0].id,
        });
      } else {
        const station: StationId = slot === 1 ? 'furnace' : slot === 2 ? 'turret' : 'wrench_bench';
        sendUiIntent({
          kind: 'rally_bot',
          botSlot: slot,
          targetKind: 'station',
          station,
        });
      }
    },
    onToggleMute: () => sendUiIntent({ kind: 'toggle_mute' }),
    onToggleReducedMotion: () => sendUiIntent({ kind: 'toggle_reduced_motion' }),
    onTogglePause: () => sendUiIntent({ kind: 'toggle_pause' }),
  });

  const overlays = createAshlineOverlays(renderer.hudLayer, {
    onContinueSaved: () => {
      const ok = restoreSavedSnapshot(runtime);
      if (ok) {
        savedSummary = peekSavedSnapshot();
        worldRenderer.juice.clear();
      }
    },
    onNewRun: () => {
      worldRenderer.juice.clear();
      sendUiIntent({ kind: 'new_run' });
    },
    onSelectLeg: (legId) => sendUiIntent({ kind: 'select_leg', legId }),
    onDepartLeg: () => {
      worldRenderer.juice.clear();
      sendUiIntent({ kind: 'depart_leg' });
    },
    onBuyRepairHull: () => sendUiIntent({ kind: 'buy_repair_hull' }),
    onBuyFuel: () => sendUiIntent({ kind: 'buy_fuel' }),
    onBuyUpgrade: (upgrade) => sendUiIntent({ kind: 'buy_upgrade', upgrade }),
    onOpenRouteMap: () => sendUiIntent({ kind: 'open_route_map' }),
    onRetryLeg: () => {
      worldRenderer.juice.clear();
      sendUiIntent({ kind: 'retry_leg' });
    },
    onResume: () => sendUiIntent({ kind: 'toggle_pause' }),
    onReturnTitle: () => {
      savedSummary = peekSavedSnapshot();
      sendUiIntent({ kind: 'return_title' });
    },
    onToggleMute: () => sendUiIntent({ kind: 'toggle_mute' }),
    onToggleReducedMotion: () => sendUiIntent({ kind: 'toggle_reduced_motion' }),
  });

  const syncLayouts = (w: number, h: number) => {
    worldRenderer.layout(w, h);
    hud.layout(w, h);
    overlays.layout(w, h);
  };
  syncLayouts(renderer.app.screen.width, renderer.app.screen.height);

  renderer.app.renderer.on('resize', (w: number, h: number) => {
    syncLayouts(w, h);
  });

  const resizeObserver = new ResizeObserver(() => {
    renderer.app.queueResize();
  });
  resizeObserver.observe(container);

  // Pointer aim & fire tracking on the canvas
  let fireHeld = false;
  let pointerWorldX = 0;
  let pointerWorldY = 0;

  const canvas = renderer.app.canvas;
  const onPointerMove = (e: PointerEvent) => {
    const pt = worldRenderer.screenToWorld(e.clientX, e.clientY);
    pointerWorldX = pt.x;
    pointerWorldY = pt.y;
    sendUiIntent({
      kind: 'set_pointer_aim',
      worldX: pointerWorldX,
      worldY: pointerWorldY,
      active: true,
      fireHeld,
      firePressed: false,
    });
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button === 0) {
      const pt = worldRenderer.screenToWorld(e.clientX, e.clientY);
      pointerWorldX = pt.x;
      pointerWorldY = pt.y;
      fireHeld = true;
      sendUiIntent({
        kind: 'set_pointer_aim',
        worldX: pointerWorldX,
        worldY: pointerWorldY,
        active: true,
        fireHeld: true,
        firePressed: true,
      });
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    if (e.button === 0 && fireHeld) {
      fireHeld = false;
      sendUiIntent({
        kind: 'set_pointer_aim',
        worldX: pointerWorldX,
        worldY: pointerWorldY,
        active: true,
        fireHeld: false,
        firePressed: false,
      });
    }
  };
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('contextmenu', onContextMenu);

  const feedbackReader = Events.reader(runtime, FeedbackEvent);

  let lastFrameMs = performance.now();
  const renderFrame = (alpha: number) => {
    const now = performance.now();
    const dtSec = Math.min(0.1, Math.max(0.001, (now - lastFrameMs) / 1000));
    lastFrameMs = now;

    const view = Inspector.run(runtime, InspectViewState);

    for (const record of feedbackReader.take()) {
      const ev = record.value;
      if (ev.kind === 'autosave_ready') {
        if (saveRunSnapshot(runtime)) {
          savedSummary = peekSavedSnapshot();
        }
      }
      audio.handleFeedback(ev);
      worldRenderer.juice.handleFeedback(ev, view.settings.reducedMotion);
    }

    worldRenderer.setAlpha(alpha);
    const renderRes = runtime.tick(worldRenderer.renderSchedule);
    if (!renderRes.ok) {
      console.error('Ashline render schedule failed:', renderRes.error);
    }

    worldRenderer.sync(view, alpha, dtSec);
    hud.sync(view);
    overlays.sync(view, savedSummary);
    audio.syncState(view);
    renderer.renderFrame();
  };

  // Expose read-only diagnostic hook for browser QA
  window.__ASHLINE_DEBUG__ = {
    backend: renderer.backend,
    getView: () => Inspector.run(runtime, InspectViewState),
    sendIntent: (intent) => sendUiIntent(intent),
  };

  renderFrame(0);

  const started = FixedLoop.start({
    source: BrowserTickSource.make(window),
    step: STEP,
    maxFrameSeconds: 0.25,
    maxStepsPerFrame: 5,
    update: () => runtime.tick(update),
    render: (frame) => {
      renderFrame(frame.alpha);
    },
    onFailure: (failure) => {
      console.error('Ashline simulation tick failed:', failure);
    },
  });
  if (!started.ok) {
    throw new Error('Failed to start Ashline fixed-step loop');
  }
  const loop = started.value;

  return {
    backend: renderer.backend,
    dispose(): void {
      loop.stop();
      resizeObserver.disconnect();
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
      delete window.__ASHLINE_DEBUG__;
      controls.dispose();
      audio.dispose();
      hud.dispose();
      overlays.dispose();
      worldRenderer.dispose();
      renderer.dispose();
      void PIXI.Assets.unload(ATLAS_JSON_PATH);
    },
  };
}
