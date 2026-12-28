import {
  Events,
  Inspector,
  Snapshot,
  getDesktopBridge,
  type BroughtGameConfig,
  type Debug,
  type FixedLoop,
  type InputCapture,
} from 'brought';
import {
  PIXI,
  PIXI3D,
  Pixi3DNodeRegistry,
  createBroughtRenderer,
  type BroughtRendererHandle,
  type NodeRegistry,
} from 'brought/render';
import {
  AimInput,
  ArenaCollider,
  ControlsInput,
  Game,
  GameSfxEvent,
  HostIntent,
  InspectHud,
  PLAYER_HEIGHT,
  SAVE_FINGERPRINT,
  createIdleAimSnapshot,
  createInitialMachines,
  createInitialResources,
  type ArenaPhysicsCollider,
  type PrismAimSnapshot,
  type PrismKeyboardDevice,
} from '../sim/index.ts';
import { createPrismAudio, type PrismAudioHandle, type PrismSfxPayload } from './audio.ts';
import { createPrismHud, type PrismHudHandle } from './hud.ts';
import {
  Nodes3D,
  RenderClock,
  SceneKitService,
  createPrismSceneKit,
  mountAimReticle,
  mountArenaEnvironment,
  renderSchedule,
  type PrismSceneKit,
} from './sceneSync.ts';

export {
  InterpolateScene3D,
  Nodes3D,
  RenderClock,
  SceneKitService,
  SyncScene3D,
  createPrismSceneKit,
  renderSchedule,
} from './sceneSync.ts';

export interface PrismViewServices {
  readonly nodes3d: NodeRegistry.HierarchicalNodeRegistry<PIXI3D.Container3D>;
  readonly renderClock: { alpha: number };
  readonly kit: PrismSceneKit;
}

export interface CreateBrowserRuntimeOptions {
  readonly controls: InputCapture.SourceOf<PrismKeyboardDevice>;
  readonly aim: InputCapture.Source<PrismAimSnapshot>;
  readonly collider: ArenaPhysicsCollider;
  readonly viewServices: PrismViewServices;
  readonly seed?: number;
  readonly debug?: Debug.Enabled;
}

export function createBrowserRuntime(options: CreateBrowserRuntimeOptions) {
  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(ControlsInput, options.controls),
      Game.Runtime.service(AimInput, options.aim),
      Game.Runtime.service(ArenaCollider, options.collider),
      Game.Runtime.service(Nodes3D, options.viewServices.nodes3d),
      Game.Runtime.service(RenderClock, options.viewServices.renderClock),
      Game.Runtime.service(SceneKitService, options.viewServices.kit),
    ),
    resources: createInitialResources(options.seed),
    machines: createInitialMachines(),
    saves: Snapshot.migrations(SAVE_FINGERPRINT),
    debug: options.debug,
  });

  if (!made.ok) {
    throw new Error(
      `Failed to create Prism Orbit browser runtime: ${JSON.stringify(made.error)}`,
    );
  }

  return made.value;
}

export type PrismBrowserRuntime = ReturnType<typeof createBrowserRuntime>;

export interface PrismViewHandle {
  readonly renderer: BroughtRendererHandle;
  readonly services: PrismViewServices;
  readonly aimInput: InputCapture.Source<PrismAimSnapshot>;
  readonly backend: 'webgpu' | 'webgl';
  attachRuntime(runtime: PrismBrowserRuntime): void;
  renderFrame(frame?: Pick<FixedLoop.Frame, 'alpha' | 'elapsedSeconds'>): void;
  dispose(): void;
}

export async function createPrismView(
  container: HTMLElement,
  config: BroughtGameConfig,
): Promise<PrismViewHandle> {
  const renderer = await createBroughtRenderer({
    ...config.renderer,
    mount: container,
    resizeTo: container,
    enable3D: true,
    view3d: {
      toneMapping: 'aces',
      shadowQuality: 'high',
      environment: {
        skyColor: 0x8db6ff,
        groundColor: 0x161d34,
        intensity: 0.85,
      },
    },
  });

  if (renderer.view3d === null || renderer.world3d === null) {
    renderer.dispose();
    throw new Error('Prism Orbit requires a 3D view (enable3D: true).');
  }

  const view3d = renderer.view3d;
  const world3d = renderer.world3d;

  view3d.camera.fov = 46;
  view3d.camera.position.set(0, 15.8, 13.6);
  view3d.camera.lookAt({ x: 0, y: 0.35, z: 0 });

  const kit = createPrismSceneKit();
  mountArenaEnvironment(world3d, kit);
  const aimReticle = mountAimReticle(world3d, kit);

  const nodes3d = Pixi3DNodeRegistry.make(world3d);
  const renderClock = { alpha: 1 };
  const audio: PrismAudioHandle = createPrismAudio();
  const desktopBridge = getDesktopBridge();

  // Reusable scratch objects for zero-allocation screen -> 3D combat-plane ray projection.
  const aimPlane = new PIXI3D.Plane().setFromNormalAndCoplanarPoint(
    { x: 0, y: 1, z: 0 },
    { x: 0, y: PLAYER_HEIGHT, z: 0 },
  );
  const pointerGlobal = new PIXI.Point();
  const projectedHit = new PIXI3D.Vector3();

  let hasPointer = false;
  let lastClientX = 0;
  let lastClientY = 0;
  let currentAim: PrismAimSnapshot = createIdleAimSnapshot();
  let disposed = false;

  const updateProjectedAim = (): void => {
    if (disposed || !hasPointer) {
      return;
    }
    if (view3d.width <= 0 || view3d.height <= 0) {
      return;
    }
    renderer.app.renderer.events.mapPositionToPoint(
      pointerGlobal,
      lastClientX,
      lastClientY,
    );
    if (!Number.isFinite(pointerGlobal.x) || !Number.isFinite(pointerGlobal.y)) {
      return;
    }
    const hit = view3d.screenToWorld(pointerGlobal, aimPlane, projectedHit);
    if (hit !== null && Number.isFinite(hit.x) && Number.isFinite(hit.z)) {
      currentAim = { active: true, x: hit.x, z: hit.z };
    }
  };

  const onWindowPointer = (event: PointerEvent): void => {
    hasPointer = true;
    lastClientX = event.clientX;
    lastClientY = event.clientY;
    updateProjectedAim();
  };

  window.addEventListener('pointermove', onWindowPointer, { passive: true });
  window.addEventListener('pointerdown', onWindowPointer, { passive: true });

  const aimInput: InputCapture.Source<PrismAimSnapshot> = {
    snapshot(): PrismAimSnapshot {
      updateProjectedAim();
      return currentAim;
    },
  };

  let activeRuntime: PrismBrowserRuntime | null = null;
  let sfxReader: Events.EventReader<PrismSfxPayload> | null = null;

  const sendIntent = (
    intent: { readonly kind: 'togglePause' | 'restart' | 'pulse' },
  ): void => {
    audio.unlock();
    if (activeRuntime !== null) {
      Events.send(activeRuntime, HostIntent, intent);
    }
  };

  const hud: PrismHudHandle = createPrismHud(
    renderer.hudLayer,
    renderer.backend,
    desktopBridge,
    {
      onTogglePause: () => sendIntent({ kind: 'togglePause' }),
      onRestart: () => sendIntent({ kind: 'restart' }),
      onQuitDesktop: desktopBridge
        ? () => {
            void desktopBridge.quit();
          }
        : undefined,
    },
  );

  // Right-click on the arena fires Pulse; left-click never fires Pulse while aiming.
  renderer.app.stage.eventMode = 'static';
  renderer.app.stage.hitArea = renderer.app.screen;
  renderer.app.stage.cursor = 'crosshair';
  const onStageTap = (event: PIXI.FederatedPointerEvent): void => {
    if (event.button === 2) {
      sendIntent({ kind: 'pulse' });
    }
  };
  renderer.app.stage.on('pointertap', onStageTap);

  const canvas = renderer.app.canvas;
  const onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };
  canvas.addEventListener('contextmenu', onContextMenu);

  const syncLayout = (): void => {
    const w = renderer.app.screen.width;
    const h = renderer.app.screen.height;
    view3d.setSize(w, h);
    renderer.app.stage.hitArea = renderer.app.screen;
    hud.layout(w, h);
    updateProjectedAim();
  };
  syncLayout();
  renderer.app.renderer.on('resize', syncLayout);

  // Render-only camera damping & subtle trauma (never touches simulation state).
  let camX = 0;
  let camZ = 0;
  let cameraTrauma = 0;
  let shakePhase = 0;
  let smoothedFps = 60;

  const attachRuntime = (runtime: PrismBrowserRuntime): void => {
    if (sfxReader !== null) {
      sfxReader.close();
      sfxReader = null;
    }
    activeRuntime = runtime;
    sfxReader = Events.reader(runtime, GameSfxEvent);
  };

  const renderFrame = (
    frame?: Pick<FixedLoop.Frame, 'alpha' | 'elapsedSeconds'>,
  ): void => {
    if (disposed || activeRuntime === null) {
      return;
    }

    const dtSeconds = frame ? Math.max(1 / 240, Math.min(0.1, frame.elapsedSeconds)) : 1 / 60;
    const instFps = Math.min(240, 1 / dtSeconds);
    smoothedFps = smoothedFps * 0.9 + instFps * 0.1;

    const hudModel = Inspector.run(activeRuntime, InspectHud);
    renderClock.alpha = hudModel.phase === 'Playing' && frame ? frame.alpha : 1;

    const synced = activeRuntime.tick(renderSchedule);
    if (!synced.ok) {
      console.error('RenderSync schedule failed:', synced.error);
    }

    if (sfxReader !== null) {
      for (const { value } of sfxReader.take()) {
        audio.playEvent(value);
        if (value.kind === 'playerHit') {
          cameraTrauma = Math.min(0.24, cameraTrauma + 0.2);
        } else if (value.kind === 'pulse') {
          cameraTrauma = Math.min(0.18, cameraTrauma + 0.12);
        }
      }
    }

    const followRate = 1 - Math.exp(-5.5 * dtSeconds);
    camX += (hudModel.playerX * 0.24 - camX) * followRate;
    camZ += (hudModel.playerZ * 0.22 - camZ) * followRate;

    cameraTrauma = Math.max(0, cameraTrauma - dtSeconds * 0.85);
    shakePhase += dtSeconds * 38;
    const shakeAmp = cameraTrauma * cameraTrauma * 0.45;
    const shakeX = Math.sin(shakePhase) * shakeAmp;
    const shakeZ = Math.cos(shakePhase * 1.3) * shakeAmp;

    view3d.camera.position.set(camX + shakeX, 15.8, camZ + 13.6 + shakeZ);
    view3d.camera.lookAt({ x: camX * 0.65, y: 0.35, z: camZ * 0.65 });

    // Re-project pointer after camera follow so the 3D reticle stays locked under the cursor.
    updateProjectedAim();
    aimReticle.update(currentAim, hudModel.elapsedSeconds, hudModel.phase === 'Playing');

    hud.update(hudModel, smoothedFps);
    renderer.renderFrame();
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;

    window.removeEventListener('pointermove', onWindowPointer);
    window.removeEventListener('pointerdown', onWindowPointer);
    canvas.removeEventListener('contextmenu', onContextMenu);

    if (sfxReader !== null) {
      sfxReader.close();
      sfxReader = null;
    }
    activeRuntime = null;

    renderer.app.renderer.off('resize', syncLayout);
    renderer.app.stage.off('pointertap', onStageTap);

    hud.dispose();
    audio.dispose();
    renderer.dispose();
    kit.dispose();
  };

  return {
    renderer,
    services: { nodes3d, renderClock, kit },
    aimInput,
    backend: renderer.backend,
    attachRuntime,
    renderFrame,
    dispose,
  };
}
