import type { AudioService, BroughtGameConfig } from 'brought/core';
import {
  createAccessibilityController,
  type AccessibilityController,
  type GamepadNavButtons,
  type InputPromptDevice,
} from 'brought/render';
import {
  createBroughtRenderer3D,
  type BroughtRenderer3D,
} from 'brought/render3d';
import {
  GAME_TUNING,
  type CombatFeedbackPayload,
  type ViewStateSnapshot,
} from '../sim/index.ts';
import { loadRiftbladeAssets, type RiftbladeAssets } from './assets.ts';
import {
  createRiftbladeHud,
  type HudCallbacks,
  type RiftbladeHudHandle,
  type RiftbladeProfileStats,
} from './hud.ts';
import {
  createEntityRenderController,
  type EntityRenderController,
} from './render.ts';
import { createCitadelScene, type CitadelSceneHandle } from './scene.ts';
import { createCombatVfx, type CombatVfxHandle } from './vfx.ts';

export { createRenderSchedule, RenderClock, Nodes3D } from './render.ts';
export type { HudCallbacks, RiftbladeProfileStats } from './hud.ts';

export interface CreateGameViewOptions {
  readonly container: HTMLElement;
  readonly config: BroughtGameConfig;
  readonly audio: AudioService;
  readonly hudCallbacks: HudCallbacks;
  readonly initialReducedMotion?: boolean;
  readonly initialShakeScale?: number;
  readonly isSteamDeckHint?: boolean;
}

export interface RiftbladeViewHandle {
  readonly backend: BroughtRenderer3D['backend'];
  readonly canvas: HTMLCanvasElement;
  readonly renderer: BroughtRenderer3D;
  readonly assets: RiftbladeAssets;
  readonly scene: CitadelSceneHandle;
  readonly entities: EntityRenderController;
  readonly vfx: CombatVfxHandle;
  readonly hud: RiftbladeHudHandle;
  readonly accessibility: AccessibilityController;
  readonly renderClock: { alpha: number };
  readonly nodes3D: EntityRenderController['registry'];
  prepareFrame(alpha: number): void;
  handleCombatEvent(event: CombatFeedbackPayload): void;
  consumeHitStop(dtSeconds: number): boolean;
  updateAndPresent(dtSeconds: number, snapshot: ViewStateSnapshot): void;
  onRunReset(): void;
  setAimCallback(callback: ((x: number, z: number) => void) | null): void;
  setHasContinueSave(hasSave: boolean): void;
  setProfileStats(profile: RiftbladeProfileStats): void;
  setAudioSettings(masterVolume: number, muted: boolean): void;
  setStatusMessage(message: string): void;
  handleModalKey(code: string, shiftKey?: boolean): boolean;
  handleModalGamepad(buttons: GamepadNavButtons): boolean;
  getPromptDevice(): InputPromptDevice;
  dispose(): Promise<void>;
}

export async function createGameView(
  options: CreateGameViewOptions,
): Promise<RiftbladeViewHandle> {
  const {
    container,
    config,
    audio,
    hudCallbacks,
    initialReducedMotion = false,
    initialShakeScale = 1,
    isSteamDeckHint = false,
  } = options;

  // WebGPU-first 3D renderer (all shipped GLBs are uncompressed; no Draco decoder needed)
  const renderer = await createBroughtRenderer3D({
    ...config.renderer,
    preference: ['webgpu', 'webgl'],
    mount: container,
    resizeTo: container,
    enable3D: true,
    view3d: {
      toneMapping: 'aces',
      exposure: 1.06,
      shadowQuality: 'medium',
      shadowFilter: 'pcf',
      environment: {
        skyColor: 0xcbe4ff,
        groundColor: 0x8f714a,
        intensity: 0.85,
      },
    },
  });

  const accessibility = createAccessibilityController({
    reducedMotion: initialReducedMotion,
    reducedMotionShakeScale: 0,
    shakeScale: initialShakeScale,
  });

  const assets = await loadRiftbladeAssets(renderer.app.renderer);
  const scene = createCitadelScene({ renderer, assets, accessibility });
  const entities = createEntityRenderController({
    world3d: renderer.world3d,
    assets,
  });
  const vfx = createCombatVfx({
    renderer,
    assets,
    entities,
    scene,
    accessibility,
  });
  const hud = createRiftbladeHud({
    renderer,
    entities,
    audio,
    accessibility,
    callbacks: hudCallbacks,
    isSteamDeckHint,
  });

  const renderClock = { alpha: 0 };

  return {
    backend: renderer.backend,
    canvas: renderer.canvas,
    renderer,
    assets,
    scene,
    entities,
    vfx,
    hud,
    accessibility,
    renderClock,
    nodes3D: entities.registry,
    prepareFrame(alpha: number): void {
      renderClock.alpha = alpha;
    },
    handleCombatEvent(event): void {
      vfx.handleEvent(event);
    },
    consumeHitStop(dtSeconds): boolean {
      return vfx.consumeHitStop(dtSeconds);
    },
    updateAndPresent(dtSeconds, snapshot): void {
      const clampedDt = Math.max(0, Math.min(0.05, dtSeconds));
      const animDt = snapshot.flow === 'Paused' ? 0 : clampedDt;
      assets.update(animDt);
      entities.update(animDt, snapshot);
      scene.update(clampedDt, snapshot, entities.getHeroVisualPosition());
      vfx.update(animDt, snapshot);
      hud.update(snapshot);
      renderer.renderFrame();
    },
    onRunReset(): void {
      vfx.clearTransients();
      const sp = GAME_TUNING.arena.playerSpawn;
      scene.cutToHero(sp.x, sp.y, sp.z);
    },
    setAimCallback(cb): void {
      scene.setAimCallback(cb);
    },
    setHasContinueSave(hasSave): void {
      hud.setHasContinueSave(hasSave);
    },
    setProfileStats(profile): void {
      hud.setProfileStats(profile);
    },
    setAudioSettings(masterVolume, muted): void {
      hud.setAudioSettings(masterVolume, muted);
    },
    setStatusMessage(message): void {
      hud.setStatusMessage(message);
    },
    handleModalKey(code, shiftKey): boolean {
      return hud.handleModalKey(code, shiftKey);
    },
    handleModalGamepad(buttons): boolean {
      return hud.handleModalGamepad(buttons);
    },
    getPromptDevice(): InputPromptDevice {
      return hud.getPromptDevice();
    },
    async dispose(): Promise<void> {
      hud.dispose();
      vfx.dispose();
      scene.dispose();
      entities.dispose();
      accessibility.dispose();
      await assets.dispose();
      renderer.dispose();
    },
  };
}
