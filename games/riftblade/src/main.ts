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
  getDesktopBridge,
  getSteamBridge,
  isDesktopRuntime,
  z,
  type BroughtGameConfig,
} from 'brought/core';
import {
  createBroughtLogger,
  createConsoleSink,
  createDesktopIpcSink,
  downloadDiagnosticBundleInBrowser,
  drainSimLogEvents,
  exportDiagnosticBundle,
  formatDiagnosticSummaryText,
  installGlobalErrorCapture,
  saveDiagnosticBundleToDesktop,
} from 'brought/logging';
import { mountFatalErrorOverlay } from 'brought/render';
import {
  createAutoSaveStore,
  createGameSaveCoordinator,
  createUnifiedSaveSystem,
} from 'brought/save';
import gameConfigJson from '../brought.config.json';
import {
  Audio,
  CombatFeedbackEvent,
  ControlsInput,
  HostIntentEvent,
  SAVE_FINGERPRINT,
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
  type GameFlowStateName,
  type HostIntentPayload,
  type ViewStateSnapshot,
} from './sim/index.ts';
import { createGameAudio } from './view/audio.ts';
import {
  Nodes3D,
  RenderClock,
  createGameView,
  createRenderSchedule,
  type RiftbladeProfileStats,
} from './view/index.ts';

const RiftbladeSettingsSchema = z.object({
  masterVolume: z.number().min(0).max(1),
  musicVolume: z.number().min(0).max(1),
  sfxVolume: z.number().min(0).max(1),
  muted: z.boolean(),
  reducedMotion: z.boolean(),
  shakeScale: z.number().min(0).max(1),
});
type RiftbladeSettings = z.infer<typeof RiftbladeSettingsSchema>;

const DEFAULT_SETTINGS: RiftbladeSettings = {
  masterVolume: 0.8,
  musicVolume: 0.48,
  sfxVolume: 0.85,
  muted: false,
  reducedMotion: false,
  shakeScale: 1,
};

const RiftbladeProfileSchema = z.object({
  runsStarted: z.int().min(0),
  runsWon: z.int().min(0),
  bestRunSeconds: z.number().min(0).nullable(),
  totalKills: z.int().min(0),
  totalChronoBreaks: z.int().min(0),
  totalPoiseBreaks: z.int().min(0),
});

const DEFAULT_PROFILE: RiftbladeProfileStats = {
  runsStarted: 0,
  runsWon: 0,
  bestRunSeconds: null,
  totalKills: 0,
  totalChronoBreaks: 0,
  totalPoiseBreaks: 0,
};

const hostKeyBindings = {
  mute: ['m'],
  reducedMotion: ['v'],
  navUp: ['ArrowUp'],
  navDown: ['ArrowDown'],
  navLeft: ['ArrowLeft'],
  navRight: ['ArrowRight'],
  navConfirm: ['Enter', ' '],
  navTab: ['Tab'],
} as const;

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
  if (!container) {
    mountFatalErrorOverlay({
      title: 'Unable to Start Riftblade',
      error: new Error('Missing #app root element'),
    });
    return;
  }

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

  // Worker-offloaded 3-lane crash-safe save system (ZERO raw localStorage game saves)
  const saveStore = createAutoSaveStore({
    namespace: config.save?.namespace ?? config.id,
  });
  const saveSystem = createUnifiedSaveSystem({
    store: saveStore,
    logger: logger.child('save'),
    worker: true,
    defaultCompression: config.save?.defaultCompression ?? 'gzip',
    createBackupByDefault: config.save?.backupOnWrite ?? true,
  });

  const saveCoordinator = createGameSaveCoordinator<RiftbladeSettings, RiftbladeProfileStats>({
    saveSystem,
    logger: logger.child('save'),
    gameId: config.id,
    gameVersion: config.version,
    settingsKey: 'settings.json',
    settingsSchema: RiftbladeSettingsSchema,
    defaultSettings: DEFAULT_SETTINGS,
    liveOpsKey: 'liveops.bsav',
    liveOpsSchema: RiftbladeProfileSchema,
    slotPrefix: 'slot_',
    slotExtension: '.bsav',
    compression: config.save?.defaultCompression ?? 'gzip',
    includeChecksum: false,
  });

  // Load persisted Lane A settings & Lane B profile before creating view
  const loadedSettingsRes = await saveCoordinator.loadSettingsOrDefault();
  let currentSettings: RiftbladeSettings = { ...loadedSettingsRes.settings };

  const loadedProfileRes = await saveCoordinator.loadLiveOps();
  let currentProfile: RiftbladeProfileStats = loadedProfileRes.ok
    ? { ...loadedProfileRes.data.snapshot }
    : { ...DEFAULT_PROFILE };

  const steamBridge = getSteamBridge();
  const isSteamDeckHint = steamBridge ? await steamBridge.isSteamDeck().catch(() => false) : false;

  const audioBundle = createGameAudio();
  const audio = audioBundle.service;
  audio.applyMixState({
    volumes: {
      master: currentSettings.masterVolume,
      music: currentSettings.musicVolume,
      sfx: currentSettings.sfxVolume,
    },
    muted: {
      master: currentSettings.muted,
    },
  });

  // Non-blocking background music preload (never plays until first user gesture unlock!)
  void audioBundle.preloadMusic();

  const clock = createGameClock();
  const { Game, GameFlow } = bindGame();
  const { setup, update, InspectViewState } = createGameSystems(Game, GameFlow);

  const persistSettings = (): void => {
    void saveCoordinator.saveSettings(currentSettings);
  };
  const persistProfile = (): void => {
    void saveCoordinator.saveLiveOps(currentProfile, { schemaVersion: 1 });
  };

  let runtimeRef: ReturnType<typeof createRuntimeOrThrow> | null = null;
  let viewRef: Awaited<ReturnType<typeof createGameView>> | null = null;
  let latestSnapshot: ViewStateSnapshot | null = null;
  let initialTitleSnapshot: unknown = null;
  let hasSavedRunSlot = false;
  let isContinuingSavedRun = false;

  const sendIntent = (intent: HostIntentPayload): void => {
    if (!runtimeRef) return;
    Events.send(runtimeRef, HostIntentEvent, intent);
  };

  const refreshContinueSlotAvailability = async (): Promise<void> => {
    const slots = await saveCoordinator.listRuntimeSlots();
    hasSavedRunSlot = slots.some((s) => s.slotId === 'autosave');
    viewRef?.setHasContinueSave(hasSavedRunSlot);
  };

  const saveCheckpointSlot = async (label: string, notifyHud: boolean): Promise<void> => {
    if (!runtimeRef) return;
    const snap = Inspector.run(runtimeRef, InspectViewState);
    const res = await saveCoordinator.saveRuntimeSlot('autosave', runtimeRef, {
      label,
      playtimeSteps: snap.ticks,
      playtimeSeconds: snap.stats.runDurationSec,
      includeChecksum: false,
    });
    if (res.ok) {
      hasSavedRunSlot = true;
      viewRef?.setHasContinueSave(true);
      if (notifyHud) {
        viewRef?.setStatusMessage('Checkpoint saved.');
      }
      logger.info('Saved run checkpoint', { slot: 'autosave', zone: snap.currentZone, bytes: res.bytesWritten });
    } else if (notifyHud) {
      viewRef?.setStatusMessage('Save failed.');
    }
  };

  const continueSavedRun = async (): Promise<void> => {
    if (!runtimeRef) return;
    isContinuingSavedRun = true;
    try {
      const res = await saveCoordinator.loadRuntimeSlot('autosave', runtimeRef);
      if (res.ok) {
        const snap = Inspector.run(runtimeRef, InspectViewState);
        if (snap.flow === 'Paused') {
          sendIntent({ _tag: 'TogglePause' });
        } else if (snap.flow === 'Title') {
          sendIntent({ _tag: 'StartRun' });
        }
        viewRef?.onRunReset();
        logger.info('Loaded saved run checkpoint', {
          slot: 'autosave',
          fromBackup: res.loadedFromBackup,
        });
      } else {
        logger.warn('Failed to load saved run slot; starting fresh run', { reason: res.message });
        isContinuingSavedRun = false;
        sendIntent({ _tag: 'StartRun' });
      }
    } finally {
      setTimeout(() => {
        isContinuingSavedRun = false;
      }, 250);
    }
  };

  const exportPlayerFeedbackBundle = async (userNote?: string) => {
    const state = runtimeRef ? Inspector.run(runtimeRef, InspectViewState) : latestSnapshot;
    const checksum = runtimeRef ? Snapshot.checksum(runtimeRef) : null;
    const bundle = await exportDiagnosticBundle({
      game: {
        id: config.id,
        name: config.name,
        version: config.version,
        targetFps: config.targetFps,
      },
      logger,
      renderer: viewRef ? { backend: viewRef.backend } : undefined,
      simulation: state
        ? {
            tickStep: state.ticks,
            hz: config.targetFps,
            saveSchemaFingerprint: SAVE_FINGERPRINT,
            worldChecksum: checksum && checksum.ok ? checksum.value : undefined,
          }
        : undefined,
      saves: await saveSystem.getDiagnosticSummary(),
      userNote,
    });
    const summaryText = formatDiagnosticSummaryText(bundle);
    const desktopResult = await saveDiagnosticBundleToDesktop(bundle, undefined, {
      reveal: false,
    });
    return { bundle, summaryText, desktopResult };
  };

  const copyDiagnosticsForPlayer = async (): Promise<void> => {
    try {
      const { bundle, summaryText, desktopResult } = await exportPlayerFeedbackBundle(
        'Player Pause Menu diagnostics export',
      );
      let copied = false;
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(summaryText);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (!desktopResult.ok) {
        downloadDiagnosticBundleInBrowser(bundle, `riftblade-diagnostics-${Date.now()}.json`);
      }
      viewRef?.setStatusMessage(
        copied
          ? 'Diagnostics copied & exported.'
          : desktopResult.ok
            ? 'Diagnostics saved to desktop folder.'
            : 'Diagnostics bundle downloaded.',
      );
    } catch (err) {
      logger.error('Failed to export diagnostics', { error: formatUnknownError(err) });
      viewRef?.setStatusMessage('Diagnostics export failed.');
    }
  };

  // Create WebGPU-first 3D view with pure-DOM fatal overlay fallback on unrecoverable GPU error
  let view: Awaited<ReturnType<typeof createGameView>>;
  try {
    view = await createGameView({
      container,
      config,
      audio,
      initialReducedMotion: currentSettings.reducedMotion,
      initialShakeScale: currentSettings.shakeScale,
      isSteamDeckHint,
      hudCallbacks: {
        onStartNewRun: () => {
          void audio.unlock();
          sendIntent({ _tag: 'StartRun' });
        },
        onContinueRun: () => {
          void audio.unlock();
          void continueSavedRun();
        },
        onResume: () => {
          sendIntent({ _tag: 'TogglePause' });
        },
        onRestartRun: () => {
          void audio.unlock();
          viewRef?.onRunReset();
          sendIntent({ _tag: 'RestartRun' });
        },
        onReturnToTitle: () => {
          viewRef?.onRunReset();
          if (runtimeRef && initialTitleSnapshot !== null) {
            const restored = Snapshot.restore(runtimeRef, initialTitleSnapshot);
            if (!restored.ok) {
              logger.warn('Failed to restore initial title snapshot; restarting run', {
                error: formatUnknownError(restored.error),
              });
              sendIntent({ _tag: 'RestartRun' });
            }
          } else {
            sendIntent({ _tag: 'RestartRun' });
          }
        },
        onPickRune: (choiceIndex) => {
          sendIntent({ _tag: 'PickShrineRune', choiceIndex });
        },
        onSaveCheckpoint: () => {
          void saveCheckpointSlot('Manual Checkpoint', true);
        },
        onCopyDiagnostics: () => {
          void copyDiagnosticsForPlayer();
        },
        onMasterVolumeChange: (vol) => {
          currentSettings = { ...currentSettings, masterVolume: vol };
          audioBundle.setMasterVolume(vol);
          persistSettings();
        },
        onMuteToggle: (muted) => {
          currentSettings = { ...currentSettings, muted };
          audioBundle.setMuted(muted);
          persistSettings();
        },
        onReducedMotionToggle: (reduced) => {
          currentSettings = { ...currentSettings, reducedMotion: reduced };
          viewRef?.accessibility.applyState({ reducedMotion: reduced });
          persistSettings();
        },
        onQuitDesktop: () => {
          if (isDesktopRuntime()) {
            void getDesktopBridge()?.quit();
          }
        },
      },
    });
  } catch (err) {
    logger.fatal('GPU / 3D renderer bootstrap failed', { error: formatUnknownError(err) });
    mountFatalErrorOverlay({
      title: 'Unable to Start Riftblade',
      subtitle: 'A WebGPU or WebGL2 graphics adapter is required to run Riftblade.',
      error: err,
      diagnostics: {
        code: 'RENDERER_INIT_FAILED',
        backendError: formatUnknownError(err),
        isSecureContext: typeof globalThis.isSecureContext === 'boolean' ? globalThis.isSecureContext : undefined,
        hasNavigatorGpu: typeof navigator !== 'undefined' && 'gpu' in navigator,
      },
      onCopyDiagnostics: async (text) => {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        }
      },
    });
    void saveSystem.dispose();
    uninstallGlobalErrors();
    void logger.dispose();
    return;
  }

  viewRef = view;
  view.setProfileStats(currentProfile);
  view.setAudioSettings(currentSettings.masterVolume, currentSettings.muted);
  void refreshContinueSlotAvailability();

  // Prevent browser right-click context menu on game canvas (RMB = Throw Riftblade / Recall-Rip)
  const preventContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };
  view.canvas.addEventListener('contextmenu', preventContextMenu);

  const renderSchedule = createRenderSchedule(Game, view.entities);

  const controls = makeControls({
    keyboard: Keyboard.actions(window, keyBindings),
    pointer: Pointer.actions(view.canvas, window, pointerBindings),
    gamepad: Gamepad.actions(window, padBindings),
  });
  const hostKeys = Keyboard.actions(window, hostKeyBindings, { preventDefault: false });

  function createRuntimeOrThrow() {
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
    return made.value;
  }

  const runtime = createRuntimeOrThrow();
  runtimeRef = runtime;

  const simLogReader = Events.reader(runtime, SimLogEventDescriptor);
  const combatFeedbackReader = Events.reader(runtime, CombatFeedbackEvent);

  const initialized = runtime.tick(setup);
  if (!initialized.ok) {
    logger.fatal('Failed to run setup schedule');
    throw new Error('Failed to run setup schedule');
  }
  const initialSave = Snapshot.save(runtime);
  if (initialSave.ok) {
    initialTitleSnapshot = initialSave.value;
  }

  // Forward 3D ground-plane mouse raycast aim directly to simulation
  view.setAimCallback((x, z) => {
    sendIntent({ _tag: 'SetAimPoint', x, z });
  });

  logger.info('Riftblade booted', {
    backend: view.backend,
    targetFps: config.targetFps,
    saveBackend: saveStore.backend,
    saveWorker: saveSystem.isUsingWorker,
  });

  // Diagnostics & read-only QA inspection globals
  (
    globalThis as {
      __broughtExportDiagnostics?: typeof exportPlayerFeedbackBundle;
      __riftbladeDebug?: {
        readonly backend: string;
        getSnapshot: () => ViewStateSnapshot | null;
        getEntityCount: () => number;
        getPromptDevice: () => string;
      };
    }
  ).__broughtExportDiagnostics = exportPlayerFeedbackBundle;

  (
    globalThis as {
      __riftbladeDebug?: {
        readonly backend: string;
        getSnapshot: () => ViewStateSnapshot | null;
        getEntityCount: () => number;
        getPromptDevice: () => string;
      };
    }
  ).__riftbladeDebug = {
    backend: view.backend,
    getSnapshot: () => latestSnapshot,
    getEntityCount: () => view.entities.getActiveEntityCount(),
    getPromptDevice: () => view.getPromptDevice(),
  };

  let lastFrameMs = performance.now();
  let lastFlow: GameFlowStateName = 'Title';
  let runStatsCommittedForRun = false;

  const prevPadNav = {
    up: false,
    down: false,
    left: false,
    right: false,
    confirm: false,
    cancel: false,
  };

  const pollGamepadModalNavigation = (modalActive: boolean): void => {
    let up = false;
    let down = false;
    let left = false;
    let right = false;
    let confirm = false;
    let cancel = false;

    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      for (const pad of pads) {
        if (!pad || !pad.connected) continue;
        const btns = pad.buttons;
        const axes = pad.axes;
        up = Boolean(btns[12]?.pressed) || (axes[1] ?? 0) < -0.55;
        down = Boolean(btns[13]?.pressed) || (axes[1] ?? 0) > 0.55;
        left = Boolean(btns[14]?.pressed) || (axes[0] ?? 0) < -0.55;
        right = Boolean(btns[15]?.pressed) || (axes[0] ?? 0) > 0.55;
        confirm = Boolean(btns[0]?.pressed);
        cancel = Boolean(btns[1]?.pressed);
        break;
      }
    }

    if (modalActive) {
      const edge = {
        up: up && !prevPadNav.up,
        down: down && !prevPadNav.down,
        left: left && !prevPadNav.left,
        right: right && !prevPadNav.right,
        confirm: confirm && !prevPadNav.confirm,
        cancel: cancel && !prevPadNav.cancel,
      };
      if (edge.up || edge.down || edge.left || edge.right || edge.confirm || edge.cancel) {
        view.handleModalGamepad(edge);
      }
    }

    prevPadNav.up = up;
    prevPadNav.down = down;
    prevPadNav.left = left;
    prevPadNav.right = right;
    prevPadNav.confirm = confirm;
    prevPadNav.cancel = cancel;
  };

  const handleHostShortcuts = (snapshot: ViewStateSnapshot): void => {
    const hk = hostKeys.snapshot();
    if (hk.actions.mute.pressed) {
      currentSettings = { ...currentSettings, muted: !currentSettings.muted };
      audioBundle.setMuted(currentSettings.muted);
      view.setAudioSettings(currentSettings.masterVolume, currentSettings.muted);
      persistSettings();
    }
    if (hk.actions.reducedMotion.pressed) {
      currentSettings = { ...currentSettings, reducedMotion: !currentSettings.reducedMotion };
      view.accessibility.applyState({ reducedMotion: currentSettings.reducedMotion });
      persistSettings();
    }

    const modalActive = snapshot.flow !== 'Playing';
    if (modalActive) {
      if (hk.actions.navUp.pressed) view.handleModalKey('ArrowUp');
      if (hk.actions.navDown.pressed) view.handleModalKey('ArrowDown');
      if (hk.actions.navLeft.pressed) view.handleModalKey('ArrowLeft');
      if (hk.actions.navRight.pressed) view.handleModalKey('ArrowRight');
      if (hk.actions.navTab.pressed) view.handleModalKey('Tab');
      if (hk.actions.navConfirm.pressed) {
        view.handleModalKey('Enter');
      }
    }

    pollGamepadModalNavigation(modalActive);
  };

  const handleFlowLifecycleTransitions = (snapshot: ViewStateSnapshot): void => {
    if (snapshot.flow === lastFlow) return;
    const prev = lastFlow;
    lastFlow = snapshot.flow;

    if (prev === 'Title' && snapshot.flow === 'Playing') {
      runStatsCommittedForRun = false;
      if (!isContinuingSavedRun) {
        currentProfile = {
          ...currentProfile,
          runsStarted: currentProfile.runsStarted + 1,
        };
        view.setProfileStats(currentProfile);
        persistProfile();
      }
    } else if (
      (snapshot.flow === 'Victory' || snapshot.flow === 'Defeat') &&
      !runStatsCommittedForRun
    ) {
      runStatsCommittedForRun = true;
      const isWin = snapshot.flow === 'Victory';
      const best =
        isWin &&
        (currentProfile.bestRunSeconds === null ||
          snapshot.stats.runDurationSec < currentProfile.bestRunSeconds)
          ? snapshot.stats.runDurationSec
          : currentProfile.bestRunSeconds;

      currentProfile = {
        runsStarted: Math.max(1, currentProfile.runsStarted),
        runsWon: currentProfile.runsWon + (isWin ? 1 : 0),
        bestRunSeconds: best,
        totalKills: currentProfile.totalKills + snapshot.stats.kills,
        totalChronoBreaks: currentProfile.totalChronoBreaks + snapshot.stats.chronoBreaks,
        totalPoiseBreaks: currentProfile.totalPoiseBreaks + snapshot.stats.poiseBreaks,
      };
      view.setProfileStats(currentProfile);
      persistProfile();
    }
  };

  const renderFrame = (alpha: number): void => {
    const nowMs = performance.now();
    const dtSeconds = Math.max(0, Math.min(0.05, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    view.prepareFrame(alpha);
    const rendered = runtime.tick(renderSchedule);
    if (!rendered.ok) {
      logger.error('Render schedule failed', { error: formatUnknownError(rendered.error) });
    }

    // Drain CombatFeedbackEvents for 3D VFX, dissolves, callouts, hit-stop, and shrine autosave
    for (const { value: evt } of combatFeedbackReader.take()) {
      view.handleCombatEvent(evt);
      if (evt._tag === 'ShrinePicked') {
        void saveCheckpointSlot('Shrine Checkpoint', false);
      }
    }

    drainSimLogEvents(simLogReader, logger.child('sim'));

    const snapshot = Inspector.run(runtime, InspectViewState);
    latestSnapshot = snapshot;

    handleHostShortcuts(snapshot);
    handleFlowLifecycleTransitions(snapshot);
    audioBundle.update(dtSeconds, snapshot);
    view.updateAndPresent(dtSeconds, snapshot);
  };

  renderFrame(0);

  let paused = document.visibilityState === 'hidden';
  const stepSeconds = 1 / config.targetFps;

  const started = FixedLoop.start({
    source: BrowserTickSource.make(window),
    step: clock.step,
    maxFrameSeconds: 0.25,
    maxStepsPerFrame: 5,
    update: () => {
      if (paused) return Result.success(undefined);
      // Poll modal keyboard/gamepad focus BEFORE sim tick so Title Continue & Pause
      // focus actions activate before sim consumes `confirm` on the same frame.
      if (latestSnapshot) {
        handleHostShortcuts(latestSnapshot);
      }
      if (view.consumeHitStop(stepSeconds)) {
        return Result.success(undefined);
      }
      return runtime.tick(update);
    },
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

  const pauseHost = (): void => {
    paused = true;
    if (latestSnapshot?.flow === 'Playing') {
      sendIntent({ _tag: 'TogglePause' });
    }
    audio.pauseAll();
    loop.reset();
    void saveSystem.flush();
    void logger.flush();
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      pauseHost();
    } else {
      paused = false;
      lastFrameMs = performance.now();
      audio.resumeAll();
      loop.reset();
    }
  };

  let disposed = false;
  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', pauseHost);
    window.removeEventListener('beforeunload', cleanup);
    view.canvas.removeEventListener('contextmenu', preventContextMenu);
    loop.stop();
    combatFeedbackReader.close();
    simLogReader.close();
    controls.dispose();
    hostKeys.dispose();
    audioBundle.dispose();
    void view.dispose();
    void saveSystem.dispose();
    uninstallGlobalErrors();
    // Dispose logger LAST per Brought lifecycle contract
    void logger.dispose();
  };

  activeCleanup = cleanup;
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', pauseHost);
  window.addEventListener('beforeunload', cleanup);
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    activeCleanup?.();
    activeCleanup = null;
  });
}

void bootstrap();
