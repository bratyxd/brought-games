import { Debug, Events, Inspector, type Result, Snapshot } from '@typeonce/ritmo';
import { BrowserHostClock, Keyboard } from '@typeonce/ritmo-browser';
import type { BroughtGameConfig } from 'brought';
import { getDesktopBridge } from 'brought/core';
import { createBroughtRenderer, PixiNodeRegistry } from 'brought/render';
import {
  createInitialMachines,
  createInitialResources,
  type DieSlot,
  FlowIntent,
  Game,
  InspectViewState,
  KEY_BINDINGS,
  KeyboardInput,
  type LaneId,
  SAVE_FINGERPRINT,
  setup,
  SfxEvent,
  type TuningData,
  TurnEvent,
  TurnIntent,
  UiToggleEvent,
  update,
  type ViewStateSnapshot,
} from '../sim/index.ts';
import { createAudioController } from './audio.ts';
import { createFxController } from './fx.ts';
import { createHudView } from './hud.ts';
import { createProceduralTextures, installParlourFonts } from './palette.ts';
import {
  DiceRegistryService,
  DieRenderContextService,
  LaneTokenRegistryService,
  LaneTokenRenderContextService,
  renderSchedule,
} from './renderSync.ts';
import { createTabletopView } from './tabletop.ts';

declare global {
  interface Window {
    __BROUGHT_DEBUG__?: {
      readonly backend: 'webgpu' | 'webgl';
      readonly getViewport: () => { readonly width: number; readonly height: number };
      readonly getState: () => ViewStateSnapshot;
    };
  }
}

export interface GameViewHandle {
  readonly backend: 'webgpu' | 'webgl';
  tickSimulation(): Result.Result<void, unknown>;
  render(dtSeconds: number): void;
  dispose(): void;
}

export async function createGameView(
  container: HTMLElement,
  config: BroughtGameConfig,
  tuning: TuningData,
): Promise<GameViewHandle> {
  const renderer = await createBroughtRenderer({
    ...config.renderer,
    mount: container,
    resizeTo: container,
    enable3D: false,
  });

  installParlourFonts();
  const textures = createProceduralTextures(renderer.app.renderer);
  const audio = createAudioController(tuning);

  let reducedMotion = false;

  const sendFlow = (
    payload: Parameters<typeof Events.send<typeof Game.schema, typeof FlowIntent>>[2],
  ) => {
    Events.send(runtime, FlowIntent, payload);
  };

  const sendPlayerTurn = (
    action: Parameters<typeof Events.send<typeof Game.schema, typeof TurnIntent>>[2]['action'],
  ) => {
    Events.send(runtime, TurnIntent, { side: 'player', action });
  };

  const tabletop = createTabletopView(tuning.board, textures, {
    onPrimaryAction: () => {
      const state = Inspector.run(runtime, InspectViewState);
      if (state.flow._tag !== 'Playing' || state.turn.activeSide !== 'player') return;
      if (state.turnPhase._tag === 'ReadyToRoll') {
        sendPlayerTurn({ _tag: 'Roll' });
      } else if (state.turnPhase._tag === 'DecidePushOrBank') {
        sendPlayerTurn({ _tag: 'Push' });
      } else if (state.turnPhase._tag === 'BustRescue') {
        sendPlayerTurn({ _tag: 'AcceptBust' });
      }
    },
    onSecondaryAction: () => {
      const state = Inspector.run(runtime, InspectViewState);
      if (state.flow._tag !== 'Playing' || state.turn.activeSide !== 'player') return;
      if (state.turnPhase._tag === 'DecidePushOrBank') {
        sendPlayerTurn({ _tag: 'Bank' });
      } else if (
        (state.turnPhase._tag === 'ChooseSlot' || state.turnPhase._tag === 'BustRescue') &&
        !state.turn.coinUsedThisRoll &&
        state.match.player.luckyCoins > 0
      ) {
        sendPlayerTurn({ _tag: 'UseLuckyCoin' });
      }
    },
    onAssignLane: (lane: LaneId) => {
      sendPlayerTurn({ _tag: 'AssignLane', lane });
    },
    onSpendCoin: () => {
      sendPlayerTurn({ _tag: 'UseLuckyCoin' });
    },
  });
  renderer.world2d.addChild(tabletop.root);

  const hud = createHudView(tuning, textures, {
    onStartGame: () => sendFlow({ _tag: 'StartGame' }),
    onTogglePause: () => sendFlow({ _tag: 'TogglePause' }),
    onRestartGame: () => sendFlow({ _tag: 'RestartGame' }),
    onToggleMute: () => {
      audio.toggleMute();
    },
    onToggleReducedMotion: () => {
      reducedMotion = !reducedMotion;
      fx.setReducedMotion(reducedMotion);
    },
    onQuitDesktop: () => {
      const bridge = getDesktopBridge();
      if (bridge) {
        void bridge.quit();
      }
    },
  });
  renderer.hudLayer.addChild(hud.root);

  const fx = createFxController(tuning, textures, tabletop, hud);

  const diceRegistry = PixiNodeRegistry.make(tabletop.diceLayer);
  const laneTokenRegistry = PixiNodeRegistry.make(tabletop.laneTokenLayer);
  const keyboard = Keyboard.actions(window, KEY_BINDINGS);

  const made = Game.Runtime.make({
    services: Game.Runtime.services(
      Game.Runtime.service(KeyboardInput, keyboard),
      Game.Runtime.service(DiceRegistryService, diceRegistry),
      Game.Runtime.service(LaneTokenRegistryService, laneTokenRegistry),
      Game.Runtime.service(DieRenderContextService, {
        textures,
        onSelectDie: (slot: DieSlot) => {
          sendPlayerTurn({ _tag: 'SelectDie', dieIndex: slot });
        },
        onDieVisualApplied: (_slot, node) => {
          fx.onDieRolled(node);
        },
      }),
      Game.Runtime.service(LaneTokenRenderContextService, {
        textures,
        onTokenCreated: (node) => {
          fx.onTokenSpawned(node);
        },
      }),
    ),
    resources: createInitialResources(tuning),
    machines: createInitialMachines(),
    saves: Snapshot.migrations(SAVE_FINGERPRINT),
    debug: import.meta.env.DEV
      ? Debug.enable({ hostClock: BrowserHostClock.make(window) })
      : undefined,
  });

  if (!made.ok) {
    audio.dispose();
    fx.dispose();
    keyboard.dispose();
    textures.dispose();
    renderer.dispose();
    throw new Error('Failed to create Gilded Stakes browser ECS runtime');
  }
  const runtime = made.value;

  const initResult = runtime.tick(setup);
  if (!initResult.ok) {
    throw new Error('Failed to run setup schedule');
  }

  const turnEvents = Events.reader(runtime, TurnEvent);
  const sfxEvents = Events.reader(runtime, SfxEvent);
  const uiToggleEvents = Events.reader(runtime, UiToggleEvent);

  const relayout = (w: number, h: number) => {
    hud.layout(w, h);
    tabletop.layout(w, h, hud.getTopBarHeight());
  };
  relayout(renderer.app.screen.width, renderer.app.screen.height);

  renderer.app.renderer.on('resize', (w: number, h: number) => {
    relayout(w, h);
  });

  const resizeObserver = new ResizeObserver(() => {
    renderer.app.queueResize();
  });
  resizeObserver.observe(container);

  window.__BROUGHT_DEBUG__ = {
    backend: renderer.backend,
    getViewport: () => ({
      width: renderer.app.screen.width,
      height: renderer.app.screen.height,
    }),
    getState: () => Inspector.run(runtime, InspectViewState),
  };

  return {
    backend: renderer.backend,
    tickSimulation() {
      return runtime.tick(update);
    },
    render(dtSeconds: number): void {
      const synced = runtime.tick(renderSchedule);
      if (!synced.ok) {
        console.error('RenderSync failed:', synced.error);
      }

      for (const { value } of uiToggleEvents.take()) {
        if (value._tag === 'ToggleMute') {
          audio.toggleMute();
        } else if (value._tag === 'ToggleReducedMotion') {
          reducedMotion = !reducedMotion;
          fx.setReducedMotion(reducedMotion);
        }
      }

      for (const { value } of turnEvents.take()) {
        fx.handleTurnEvent(value);
      }

      for (const { value } of sfxEvents.take()) {
        audio.play(value);
      }

      audio.step(dtSeconds);
      fx.step(dtSeconds);

      const state = Inspector.run(runtime, InspectViewState);
      tabletop.update(state);
      hud.update(state, audio.isMuted(), reducedMotion);
      renderer.renderFrame();
    },
    dispose(): void {
      delete window.__BROUGHT_DEBUG__;
      resizeObserver.disconnect();
      turnEvents.close();
      sfxEvents.close();
      uiToggleEvents.close();
      audio.dispose();
      fx.dispose();
      keyboard.dispose();
      diceRegistry.clear();
      laneTokenRegistry.clear();
      tabletop.dispose();
      hud.dispose();
      textures.dispose();
      renderer.dispose();
    },
  };
}
