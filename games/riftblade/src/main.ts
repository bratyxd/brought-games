import { BrowserHostClock, BrowserTickSource, Debug, FixedLoop, Gamepad, Inspector, Keyboard, Result, Snapshot, defineGameConfig, type BroughtGameConfig } from 'brought/core';
import { createGameAudio } from './view/audio.ts';
import {
  createBroughtLogger,
  createConsoleSink,
  createDesktopIpcSink,
  exportDiagnosticBundle,
  formatDiagnosticSummaryText,
  installGlobalErrorCapture,
  saveDiagnosticBundleToDesktop,
} from 'brought/logging';
import { createAutoSaveStore, createUnifiedSaveSystem } from 'brought/save';
import gameConfigJson from '../brought.config.json';
import {
  Audio, bindGame, ControlsInput, createGameClock, createGameSystems,
  createInitialResources, createSaveMigrations, keyBindings, makeControls, padBindings,
} from './sim/index.ts';
import { Nodes3D, RenderClock, createGameView, createRenderSchedule } from './view/index.ts';

let activeCleanup: (() => void) | null = null;

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) throw new Error('Missing #app root element');

  const config = defineGameConfig(gameConfigJson as unknown as BroughtGameConfig);

  const logger = createBroughtLogger({
    level: import.meta.env.DEV ? 'debug' : (config.logging?.level ?? 'info'),
    category: config.id,
    maxEntries: config.logging?.maxEntries ?? 2000,
    redact: config.logging?.redact ?? true,
    sinks: [
      createConsoleSink({ minLevel: import.meta.env.DEV ? 'debug' : 'warn' }),
      createDesktopIpcSink(),
    ],
  });
  const uninstallGlobalErrors = installGlobalErrorCapture(logger);

  const saveStore = createAutoSaveStore({
    namespace: config.save?.namespace ?? config.id,
  });
  const saveSystem = createUnifiedSaveSystem({
    store: saveStore,
    logger: logger.child('save'),
    defaultCompression: config.save?.defaultCompression ?? 'gzip',
    createBackupByDefault: config.save?.backupOnWrite ?? true,
  });

  const clock = createGameClock(config.targetFps);
  const Game = bindGame(clock);
  const { setup, update, InspectViewState } = createGameSystems(Game, clock);
  const renderSchedule = createRenderSchedule(Game);

  const view = await createGameView(container, config);
  const audioBundle = createGameAudio();
  const audio = audioBundle.service;
  const controls = makeControls({
    keyboard: Keyboard.actions(window, keyBindings),
    gamepad: Gamepad.actions(window, padBindings),
  });

  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(ControlsInput, controls),
      Game.Runtime.service(Audio, audio),
      Game.Runtime.service(RenderClock, view.renderClock),
      Game.Runtime.service(Nodes3D, view.nodes3D),
    ),
    resources: createInitialResources(clock),
    saves: createSaveMigrations(),
    debug: import.meta.env.DEV ? Debug.enable({ hostClock: BrowserHostClock.make(window) }) : undefined,
  });
  if (!made.ok) {
    logger.fatal("Failed to create Brought ECS runtime");
    throw new Error("Failed to create Brought ECS runtime");
  }
  const runtime = made.value;

  const initialized = runtime.tick(setup);
  if (!initialized.ok) {
    logger.fatal("Failed to run setup schedule");
    throw new Error("Failed to run setup schedule");
  }

  logger.info('Game booted', {
    backend: view.backend,
    targetFps: config.targetFps,
    saveBackend: saveStore.backend,
  });

  const exportPlayerFeedbackBundle = async (userNote?: string) => {
    const state = Inspector.run(runtime, InspectViewState);
    const checksum = Snapshot.checksum(runtime);
    const bundle = await exportDiagnosticBundle({
      game: {
        id: config.id,
        name: config.name,
        version: config.version,
        targetFps: config.targetFps,
      },
      logger,
      renderer: { backend: view.backend },
      simulation: {
        tickStep: state.ticks,
        hz: config.targetFps,
        worldChecksum: checksum.ok ? checksum.value : undefined,
      },
      saves: await saveSystem.getDiagnosticSummary(),
      userNote,
    });
    const summaryText = formatDiagnosticSummaryText(bundle);
    const desktopResult = await saveDiagnosticBundleToDesktop(bundle, undefined, {
      reveal: false,
    });
    return { bundle, summaryText, desktopResult };
  };

  (
    globalThis as {
      __broughtExportDiagnostics?: typeof exportPlayerFeedbackBundle;
    }
  ).__broughtExportDiagnostics = exportPlayerFeedbackBundle;
  const renderFrame = (alpha: number): void => {
    view.prepareFrame(alpha);
    const rendered = runtime.tick(renderSchedule);
    if (!rendered.ok) logger.error("Render schedule failed", { error: String(rendered.error) });
    view.present(Inspector.run(runtime, InspectViewState).ticks);
  };
  renderFrame(0);

  let paused = document.visibilityState === 'hidden';
  const started = FixedLoop.start({
    source: BrowserTickSource.make(window),
    step: clock.step,
    maxFrameSeconds: 0.25,
    maxStepsPerFrame: 5,
    update: () => (paused ? Result.success(undefined) : runtime.tick(update)),
    render: (frame) => renderFrame(frame.alpha),
    onFailure: (failure) => {
      logger.error("Simulation tick failed", { error: String(failure) });
    },
  });
  if (!started.ok) {
    logger.fatal("Failed to start Brought fixed-step loop");
    throw new Error("Failed to start Brought fixed-step loop");
  }
  const loop = started.value;

  // Pause & reset accumulator cleanly on Steam Alt-Tab/Overlay, Electron hide, or Web tab switch.
  const pauseLoop = (): void => {
    paused = true;
    audio.pauseAll();
    loop.reset();
    void logger.flush();
  };
  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      pauseLoop();
    } else {
      paused = false;
      audio.resumeAll();
      loop.reset();
    }
  };

  let disposed = false;
  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', pauseLoop);
    window.removeEventListener('beforeunload', cleanup);
    loop.stop();
    controls.dispose();
    audioBundle.dispose();
    view.dispose();
    void saveSystem.dispose();
    uninstallGlobalErrors();
    void logger.dispose();
  };

  activeCleanup = cleanup;
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', pauseLoop);
  window.addEventListener('beforeunload', cleanup);
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    activeCleanup?.();
    activeCleanup = null;
  });
}

void bootstrap();
