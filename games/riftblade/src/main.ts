import {
  BrowserHostClock,
  BrowserTickSource,
  Debug,
  Events,
  FixedLoop,
  Gamepad,
  Inspector,
  Keyboard,
  Pointer,
  Result,
  Snapshot,
  defineGameConfig,
  type BroughtGameConfig,
} from 'brought/core';
import {
  createBroughtLogger,
  createConsoleSink,
  createDesktopIpcSink,
  drainSimLogEvents,
  exportDiagnosticBundle,
  formatDiagnosticSummaryText,
  installGlobalErrorCapture,
  saveDiagnosticBundleToDesktop,
} from 'brought/logging';
import { createAutoSaveStore, createUnifiedSaveSystem } from 'brought/save';
import gameConfigJson from '../brought.config.json';
import {
  Audio,
  ControlsInput,
  SimLogEventDescriptor,
  bindGame,
  createGameClock,
  createGameSystems,
  createInitialResources,
  createSaveMigrations,
  keyBindings,
  makeControls,
  padBindings,
  pointerBindings,
} from './sim/index.ts';
import { createGameAudio } from './view/audio.ts';
import { Nodes3D, RenderClock, createGameView, createRenderSchedule } from './view/index.ts';

let activeCleanup: (() => void) | null = null;

function formatUnknownError(value: unknown): string {
  if (value instanceof Error) return value.message;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return 'Unknown error';
  }
}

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

  const clock = createGameClock();
  const { Game, GameFlow } = bindGame();
  const { setup, update, InspectViewState } = createGameSystems(Game, GameFlow);
  const renderSchedule = createRenderSchedule(Game);

  const view = await createGameView(container, config);
  const audioBundle = createGameAudio();
  const audio = audioBundle.service;
  const controls = makeControls({
    keyboard: Keyboard.actions(window, keyBindings),
    pointer: Pointer.actions(view.canvas, window, pointerBindings),
    gamepad: Gamepad.actions(window, padBindings),
  });

  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(ControlsInput, controls),
      Game.Runtime.service(Audio, audio),
      Game.Runtime.service(RenderClock, view.renderClock),
      Game.Runtime.service(Nodes3D, view.nodes3D),
    ),
    resources: createInitialResources(),
    machines: Game.Runtime.machines(Game.Runtime.machine(GameFlow, { _tag: 'Title' })),
    saves: createSaveMigrations(),
    debug: import.meta.env.DEV ? Debug.enable({ hostClock: BrowserHostClock.make(window) }) : undefined,
  });
  if (!made.ok) {
    logger.fatal('Failed to create Brought ECS runtime');
    throw new Error('Failed to create Brought ECS runtime');
  }
  const runtime = made.value;
  const simLogReader = Events.reader(runtime, SimLogEventDescriptor);

  const initialized = runtime.tick(setup);
  if (!initialized.ok) {
    logger.fatal('Failed to run setup schedule');
    throw new Error('Failed to run setup schedule');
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
    if (!rendered.ok) {
      logger.error('Render schedule failed', { error: formatUnknownError(rendered.error) });
    }
    drainSimLogEvents(simLogReader, logger.child('sim'));
    view.present(Inspector.run(runtime, InspectViewState));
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
      logger.error('Simulation tick failed', { error: formatUnknownError(failure) });
    },
  });
  if (!started.ok) {
    logger.fatal('Failed to start Brought fixed-step loop');
    throw new Error('Failed to start Brought fixed-step loop');
  }
  const loop = started.value;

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
    simLogReader.close();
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
