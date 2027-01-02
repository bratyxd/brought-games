import { isDesktopRuntime, type AudioService } from 'brought/core';
import {
  HStack,
  HudAnchorContainer,
  PIXI,
  STEAMDECK_GLYPHS,
  UiButton,
  UiPanel,
  UiProgressBar,
  UiSlider,
  UiToggle,
  VStack,
  createFocusManager,
  createInputPromptResolver,
  detectGamepadPromptDevice,
  type AccessibilityController,
  type FocusManager,
  type GamepadNavButtons,
  type InputPromptDevice,
} from 'brought/render';
import { WorldLabelLayer, type BroughtRenderer3D } from 'brought/render3d';
import type {
  GameFlowStateName,
  RuneId,
  ViewStateSnapshot,
  ZoneId,
} from '../sim/index.ts';
import type { EntityRenderController } from './render.ts';

export interface RiftbladeProfileStats {
  readonly runsStarted: number;
  readonly runsWon: number;
  readonly bestRunSeconds: number | null;
  readonly totalKills: number;
  readonly totalChronoBreaks: number;
  readonly totalPoiseBreaks: number;
}

export interface HudCallbacks {
  readonly onStartNewRun: () => void;
  readonly onContinueRun: () => void;
  readonly onResume: () => void;
  readonly onRestartRun: () => void;
  readonly onReturnToTitle: () => void;
  readonly onPickRune: (choiceIndex: 0 | 1 | 2) => void;
  readonly onSaveCheckpoint: () => void;
  readonly onCopyDiagnostics: () => void;
  readonly onMasterVolumeChange: (volume: number) => void;
  readonly onMuteToggle: (muted: boolean) => void;
  readonly onReducedMotionToggle: (reduced: boolean) => void;
  readonly onQuitDesktop?: () => void;
}

export interface RiftbladeHudHandle {
  update(snapshot: ViewStateSnapshot): void;
  setHasContinueSave(hasSave: boolean): void;
  setProfileStats(profile: RiftbladeProfileStats): void;
  setAudioSettings(masterVolume: number, muted: boolean): void;
  setStatusMessage(message: string): void;
  handleModalKey(code: string, shiftKey?: boolean): boolean;
  handleModalGamepad(buttons: GamepadNavButtons): boolean;
  getPromptDevice(): InputPromptDevice;
  dispose(): void;
}

interface RuneMeta {
  readonly name: string;
  readonly shortTag: string;
  readonly accent: number;
  readonly description: string;
}

const RUNE_CATALOG: Readonly<Record<RuneId, RuneMeta>> = {
  twin_echo: {
    name: 'TWIN ECHO',
    shortTag: 'ECHO',
    accent: 0x38bdf8,
    description: 'Recall-Rip leaves a Rift Echo that\ndetonates for 1.25x ATK & 36 Poise.',
  },
  chrono_edge: {
    name: 'CHRONO EDGE',
    shortTag: 'CHRONO',
    accent: 0x67e8f9,
    description: 'Chrono-Break lasts +50% longer,\n+25% move speed & +35% Rift Crit.',
  },
  shatterstep: {
    name: 'SHATTERSTEP',
    shortTag: 'SHATTER',
    accent: 0xf59e0b,
    description: 'Warp-Strike Rift Nova gains +45%\nradius and +60% Poise shatter.',
  },
  siphon_tether: {
    name: 'SIPHON TETHER',
    shortTag: 'SIPHON',
    accent: 0x34d399,
    description: 'Every enemy ruptured by Recall-Rip\nheals 12% HP & restores +15 Aether.',
  },
  gale_cleave: {
    name: 'GALE CLEAVE',
    shortTag: 'GALE',
    accent: 0x22d3ee,
    description: '3rd combo finisher & Charged Cleave\nlaunch a piercing cyan blade wave.',
  },
  iron_aegis: {
    name: 'IRON AEGIS',
    shortTag: 'AEGIS',
    accent: 0xeab308,
    description: '+35 Max HP, +1 Max Flask charge,\nCharged Cleave gains Hyper-Armor.',
  },
};

const ZONE_LABELS: Readonly<Record<ZoneId, string>> = {
  causeway: 'SUNLIT CAUSEWAY',
  cloister: 'SHATTERED CLOISTER',
  sanctum: 'SANCTUM OF THE RIFT WARDEN',
};

function formatDuration(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface EnemyBarEntry {
  readonly id: string;
  readonly container: PIXI.Container;
  readonly bg: PIXI.Graphics;
  readonly hpFill: PIXI.Graphics;
  readonly poiseFill: PIXI.Graphics;
  readonly tagText: PIXI.BitmapText;
  lastHpRatio: number;
  lastPoiseRatio: number;
  lastTag: string;
}

interface AbilityTile {
  readonly panel: UiPanel;
  readonly keyText: PIXI.BitmapText;
  readonly nameText: PIXI.BitmapText;
  readonly subText: PIXI.BitmapText;
  readonly accentBar: PIXI.Graphics;
  lastHighlight: boolean;
  lastReady: boolean;
}

interface ShrineCardWidget {
  readonly container: PIXI.Container;
  readonly bg: PIXI.Graphics;
  readonly accentBar: PIXI.Graphics;
  readonly keyText: PIXI.BitmapText;
  readonly titleText: PIXI.BitmapText;
  readonly descText: PIXI.BitmapText;
  runeId: RuneId;
  accent: number;
  focused: boolean;
  hovered: boolean;
  width: number;
  height: number;
  redraw(): void;
}

export function createRiftbladeHud(options: {
  readonly renderer: BroughtRenderer3D;
  readonly entities: EntityRenderController;
  readonly audio: AudioService;
  readonly accessibility: AccessibilityController;
  readonly callbacks: HudCallbacks;
  readonly isSteamDeckHint?: boolean;
}): RiftbladeHudHandle {
  const { renderer, entities, audio, accessibility, callbacks, isSteamDeckHint = false } = options;
  const { hudLayer, view3d } = renderer;

  // ── 1. Input Prompt Resolver (Keyboard / Steam Deck / Xbox / PS / Switch)
  const promptResolver = createInputPromptResolver({
    initialDevice: 'keyboard',
    bindings: {
      attack: { keyboard: 'MouseLeft', gamepad: 'west' },
      riftThrow: { keyboard: 'MouseRight', gamepad: 'rightBumper' },
      warpStrike: { keyboard: 'KeyQ', gamepad: 'leftBumper' },
      dash: { keyboard: 'Space', gamepad: 'south' },
      flask: { keyboard: 'KeyF', gamepad: 'north' },
      interact: { keyboard: 'KeyE', gamepad: 'east' },
      pause: { keyboard: 'Escape', gamepad: 'start' },
      confirm: { keyboard: 'Enter', gamepad: 'south' },
      restart: { keyboard: 'KeyR', gamepad: 'select' },
      choice1: { keyboard: 'Digit1', gamepad: 'dpadLeft' },
      choice2: { keyboard: 'Digit2', gamepad: 'dpadUp' },
      choice3: { keyboard: 'Digit3', gamepad: 'dpadRight' },
    },
    glyphOverrides: {
      keyboard: {
        MouseLeft: 'LMB/J',
        MouseRight: 'RMB/K',
        KeyQ: 'Q',
        Space: 'SPACE',
        KeyF: 'F',
        KeyE: 'E',
        Escape: 'ESC',
        Enter: 'ENTER',
        KeyR: 'R',
        Digit1: '1',
        Digit2: '2',
        Digit3: '3',
      },
      steamdeck: STEAMDECK_GLYPHS,
    },
  });

  const hudRoot = new PIXI.Container({ label: 'riftblade_hud_root' });
  hudLayer.addChild(hudRoot);

  // World-space micro-bars & shrine interact prompt layer (under modals!)
  const worldBarsLayer = new WorldLabelLayer('world_micro_bars');
  worldBarsLayer.eventMode = 'none';
  worldBarsLayer.interactiveChildren = false;
  hudRoot.addChild(worldBarsLayer);

  // Gameplay HUD container (visible during Playing)
  const gameplayHud = new PIXI.Container({ label: 'gameplay_hud' });
  gameplayHud.eventMode = 'none';
  hudRoot.addChild(gameplayHud);

  // ── 2. Top-Left Hero Vitals Panel ───────────────────────────────────────
  const topLeftAnchor = new HudAnchorContainer({
    anchor: 'top-left',
    offsetX: 14,
    offsetY: 14,
    label: 'hud_top_left',
  });
  gameplayHud.addChild(topLeftAnchor);

  const heroPanel = new UiPanel({
    width: 224,
    height: 126,
    radius: 8,
    fillColor: 0x0b1222,
    fillAlpha: 0.84,
    borderColor: 0xc9a35a,
    borderWidth: 1.5,
  });
  topLeftAnchor.addChild(heroPanel);

  const heroVStack = new VStack({ gap: 6, padding: 10, align: 'start' });
  heroPanel.content.addChild(heroVStack);

  const heroHeaderText = new PIXI.BitmapText({
    text: 'LV 1   ATK 22',
    style: { fontFamily: 'sans-serif', fontSize: 13, fontWeight: 'bold', fill: 0xf8e7c2 },
  });
  heroVStack.addChild(heroHeaderText);

  const hpBar = new UiProgressBar({
    width: 204,
    height: 18,
    value: 1,
    backgroundColor: 0x26121b,
    fillColor: 0xe11d48,
    borderColor: 0x6b2137,
    radius: 4,
    showText: true,
    textStyle: { fontFamily: 'sans-serif', fontSize: 11, fontWeight: 'bold', fill: 0xffffff },
  });
  heroVStack.addChild(hpBar);

  const aetherBar = new UiProgressBar({
    width: 204,
    height: 14,
    value: 1,
    backgroundColor: 0x0c2130,
    fillColor: 0x06b6d4,
    borderColor: 0x155e75,
    radius: 4,
    showText: true,
    textStyle: { fontFamily: 'sans-serif', fontSize: 10, fontWeight: 'bold', fill: 0xe0f2fe },
  });
  heroVStack.addChild(aetherBar);

  const xpBar = new UiProgressBar({
    width: 204,
    height: 7,
    value: 0,
    backgroundColor: 0x1e293b,
    fillColor: 0xf59e0b,
    borderColor: 0x475569,
    radius: 3,
    showText: false,
  });
  heroVStack.addChild(xpBar);

  const heroSubRow = new PIXI.BitmapText({
    text: 'DASH 2/2   FLASK 3/3',
    style: { fontFamily: 'sans-serif', fontSize: 11, fontWeight: 'bold', fill: 0xcbd5e1 },
  });
  heroVStack.addChild(heroSubRow);

  const heroRunesText = new PIXI.BitmapText({
    text: '',
    style: { fontFamily: 'sans-serif', fontSize: 10, fontWeight: 'bold', fill: 0x67e8f9 },
  });
  heroVStack.addChild(heroRunesText);
  heroVStack.layout();

  // ── 3. Top-Center Zone Banner, Chrono Strip & Boss Bar ──────────────────
  const topCenterAnchor = new HudAnchorContainer({
    anchor: 'top-center',
    offsetX: 0,
    offsetY: 12,
    label: 'hud_top_center',
  });
  gameplayHud.addChild(topCenterAnchor);

  const topCenterStack = new VStack({ gap: 6, padding: 0, align: 'center' });
  topCenterAnchor.addChild(topCenterStack);

  const zonePanel = new UiPanel({
    width: 280,
    height: 32,
    radius: 6,
    fillColor: 0x0b1222,
    fillAlpha: 0.82,
    borderColor: 0xc9a35a,
    borderWidth: 1.5,
  });
  const zoneText = new PIXI.BitmapText({
    text: 'SUNLIT CAUSEWAY',
    style: { fontFamily: 'sans-serif', fontSize: 12, fontWeight: 'bold', fill: 0xf8e7c2 },
  });
  zoneText.anchor.set(0.5, 0.5);
  zoneText.position.set(140, 16);
  zonePanel.content.addChild(zoneText);
  topCenterStack.addChild(zonePanel);

  // Chrono-Break static indicator bar
  const chronoPanel = new UiPanel({
    width: 220,
    height: 22,
    radius: 5,
    fillColor: 0x082f49,
    fillAlpha: 0.9,
    borderColor: 0x38f2ff,
    borderWidth: 1.5,
  });
  const chronoBar = new UiProgressBar({
    width: 204,
    height: 12,
    value: 1,
    backgroundColor: 0x0c192c,
    fillColor: 0x22d3ee,
    borderColor: 0x0e7490,
    radius: 3,
    showText: true,
    textStyle: { fontFamily: 'sans-serif', fontSize: 9, fontWeight: 'bold', fill: 0xffffff },
  });
  chronoBar.position.set(8, 5);
  chronoPanel.content.addChild(chronoBar);
  chronoPanel.visible = false;
  topCenterStack.addChild(chronoPanel);

  // Boss HP & Poise Bar
  const bossPanel = new UiPanel({
    width: 340,
    height: 66,
    radius: 8,
    fillColor: 0x150d1c,
    fillAlpha: 0.9,
    borderColor: 0xdc2626,
    borderWidth: 1.5,
  });
  const bossNameText = new PIXI.BitmapText({
    text: 'THE RIFT WARDEN',
    style: { fontFamily: 'sans-serif', fontSize: 12, fontWeight: 'bold', fill: 0xfef3c7 },
  });
  bossNameText.anchor.set(0.5, 0);
  bossNameText.position.set(170, 6);
  const bossHpBar = new UiProgressBar({
    width: 316,
    height: 18,
    value: 1,
    backgroundColor: 0x2a0f18,
    fillColor: 0xdc2626,
    borderColor: 0x7f1d1d,
    radius: 4,
    showText: true,
    textStyle: { fontFamily: 'sans-serif', fontSize: 11, fontWeight: 'bold', fill: 0xffffff },
  });
  bossHpBar.position.set(12, 24);
  const bossPoiseBar = new UiProgressBar({
    width: 316,
    height: 10,
    value: 1,
    backgroundColor: 0x261c0b,
    fillColor: 0xf59e0b,
    borderColor: 0x78350f,
    radius: 3,
    showText: true,
    textStyle: { fontFamily: 'sans-serif', fontSize: 8, fontWeight: 'bold', fill: 0xffffff },
  });
  bossPoiseBar.position.set(12, 47);
  bossPanel.content.addChild(bossNameText, bossHpBar, bossPoiseBar);
  bossPanel.visible = false;
  topCenterStack.addChild(bossPanel);

  // ── 4. Top-Right Compact Pause / Controls Hint ──────────────────────────
  const topRightAnchor = new HudAnchorContainer({
    anchor: 'top-right',
    offsetX: -14,
    offsetY: 14,
    label: 'hud_top_right',
  });
  gameplayHud.addChild(topRightAnchor);

  const pauseHintPanel = new UiPanel({
    width: 118,
    height: 32,
    radius: 6,
    fillColor: 0x0b1222,
    fillAlpha: 0.78,
    borderColor: 0x475569,
    borderWidth: 1,
  });
  pauseHintPanel.position.set(-118, 0);
  const pauseHintText = new PIXI.BitmapText({
    text: '[ESC] PAUSE',
    style: { fontFamily: 'sans-serif', fontSize: 11, fontWeight: 'bold', fill: 0xcbd5e1 },
  });
  pauseHintText.anchor.set(0.5, 0.5);
  pauseHintText.position.set(59, 16);
  pauseHintPanel.content.addChild(pauseHintText);
  topRightAnchor.addChild(pauseHintPanel);

  // ── 5. Bottom-Center Dynamic Ability Dock ───────────────────────────────
  const bottomCenterAnchor = new HudAnchorContainer({
    anchor: 'bottom-center',
    offsetX: 0,
    offsetY: -12,
    label: 'hud_bottom_center',
  });
  gameplayHud.addChild(bottomCenterAnchor);

  const dockHStack = new HStack({ gap: 8, padding: 0, align: 'center' });
  bottomCenterAnchor.addChild(dockHStack);

  const createAbilityTile = (width: number, height: number): AbilityTile => {
    const panel = new UiPanel({
      width,
      height,
      radius: 7,
      fillColor: 0x0b1222,
      fillAlpha: 0.86,
      borderColor: 0x475569,
      borderWidth: 1.5,
    });
    const accentBar = new PIXI.Graphics();
    panel.content.addChild(accentBar);

    const keyText = new PIXI.BitmapText({
      text: '[KEY]',
      style: { fontFamily: 'sans-serif', fontSize: 10, fontWeight: 'bold', fill: 0x94a3b8 },
    });
    keyText.anchor.set(0.5, 0);
    keyText.position.set(width * 0.5, 7);

    const nameText = new PIXI.BitmapText({
      text: 'ACTION',
      style: { fontFamily: 'sans-serif', fontSize: 11, fontWeight: 'bold', fill: 0xf8fafc },
    });
    nameText.anchor.set(0.5, 0);
    nameText.position.set(width * 0.5, 22);

    const subText = new PIXI.BitmapText({
      text: 'READY',
      style: { fontFamily: 'sans-serif', fontSize: 10, fill: 0x38bdf8 },
    });
    subText.anchor.set(0.5, 0);
    subText.position.set(width * 0.5, 39);

    panel.content.addChild(keyText, nameText, subText);
    dockHStack.addChild(panel);
    return {
      panel,
      keyText,
      nameText,
      subText,
      accentBar,
      lastHighlight: false,
      lastReady: true,
    };
  };

  const dockTiles: AbilityTile[] = [
    createAbilityTile(132, 58), // 0: Attack / Hold Cleave
    createAbilityTile(132, 58), // 1: Throw Blade <-> Recall-Rip
    createAbilityTile(132, 58), // 2: Warp-Strike / Lunge
    createAbilityTile(124, 58), // 3: Rift Dash
    createAbilityTile(116, 58), // 4: Aether Flask
  ];

  const updateAbilityTileStyle = (tile: AbilityTile, highlight: boolean, ready: boolean): void => {
    if (tile.lastHighlight === highlight && tile.lastReady === ready) return;
    tile.lastHighlight = highlight;
    tile.lastReady = ready;
    const w = tile.panel.uiWidth;
    tile.accentBar.clear();
    const barColor = highlight ? 0x22d3ee : ready ? 0xc9a35a : 0x334155;
    tile.accentBar.roundRect(6, 2, w - 12, 3, 2).fill(barColor);
    tile.panel.alpha = ready ? 1 : 0.62;
  };

  // ── 6. World Micro-Bars (Enemies & Shrine Prompt) ───────────────────────
  const enemyBars = new Map<number, EnemyBarEntry>();

  const getOrCreateEnemyBar = (id: number, archetype: string): EnemyBarEntry => {
    let entry = enemyBars.get(id);
    if (entry) return entry;

    const container = new PIXI.Container();
    container.eventMode = 'none';
    const w = archetype === 'sentinel' ? 66 : 56;
    const bg = new PIXI.Graphics();
    bg.roundRect(-w * 0.5 - 1, -1, w + 2, 13, 3).fill({ color: 0x0b1020, alpha: 0.85 });

    const hpFill = new PIXI.Graphics();
    const poiseFill = new PIXI.Graphics();
    const tagText = new PIXI.BitmapText({
      text: '',
      style: {
        fontFamily: 'sans-serif',
        fontSize: 9,
        fontWeight: 'bold',
        fill: 0x67e8f9,
        stroke: { color: 0x0b1020, width: 2 },
      },
    });
    tagText.anchor.set(0.5, 1);
    tagText.position.set(0, -4);

    container.addChild(bg, hpFill, poiseFill, tagText);
    const barId = `enemy_bar_${id}`;
    const yOffset = archetype === 'sentinel' ? 2.65 : 2.25;
    worldBarsLayer.track(barId, container, () => {
      const p = entities.getEntityVisualPosition(id);
      return p ? { x: p.x, y: p.y + yOffset, z: p.z } : { x: 0, y: -100, z: 0 };
    });

    entry = {
      id: barId,
      container,
      bg,
      hpFill,
      poiseFill,
      tagText,
      lastHpRatio: -1,
      lastPoiseRatio: -1,
      lastTag: '',
    };
    enemyBars.set(id, entry);
    return entry;
  };

  // Shrine contextual interact prompt (tracked ONLY while active so WorldLabelLayer never unhides it)
  const shrinePromptContainer = new PIXI.Container();
  shrinePromptContainer.eventMode = 'none';
  const shrinePromptBg = new PIXI.Graphics();
  shrinePromptBg.roundRect(-124, -16, 248, 30, 6).fill({ color: 0x0b1222, alpha: 0.9 }).stroke({
    color: 0x38f2ff,
    width: 1.5,
  });
  const shrinePromptText = new PIXI.BitmapText({
    text: '[E] COMMUNE WITH RUNE SHRINE',
    style: { fontFamily: 'sans-serif', fontSize: 11, fontWeight: 'bold', fill: 0xe0f2fe },
  });
  shrinePromptText.anchor.set(0.5, 0.5);
  shrinePromptText.position.set(0, -1);
  shrinePromptContainer.addChild(shrinePromptBg, shrinePromptText);

  let shrinePromptPos = { x: 0, y: 3.3, z: 0 };
  let shrinePromptTracked = false;

  // ── 7. Modal Backdrop, Anchor & FocusManager ────────────────────────────
  const modalScrim = new PIXI.Graphics({ label: 'modal_scrim' });
  modalScrim.eventMode = 'static';
  modalScrim.visible = false;
  hudRoot.addChild(modalScrim);

  const modalCenterAnchor = new HudAnchorContainer({
    anchor: 'center',
    label: 'hud_modal_center',
  });
  hudRoot.addChild(modalCenterAnchor);

  const focusRingLayer = new PIXI.Container({ label: 'hud_focus_ring_layer' });
  focusRingLayer.eventMode = 'none';
  hudRoot.addChild(focusRingLayer);

  const focusManager: FocusManager = createFocusManager({
    focusRingLayer,
    ringColor: 0x38f2ff,
    ringWidth: 2.5,
    ringPadding: 4,
    wrap: true,
    onCancel: () => {
      if (activeFlow === 'Paused') {
        callbacks.onResume();
      }
    },
  });

  // ── 7a. Title Overlay Modal (over live sunlit 3D Citadel!) ──────────────
  const titleModal = new UiPanel({
    width: 470,
    height: 332,
    radius: 12,
    fillColor: 0x0b1222,
    fillAlpha: 0.84,
    borderColor: 0xd4a85a,
    borderWidth: 2,
    blockPointer: true,
    label: 'modal_title',
  });
  titleModal.visible = false;
  modalCenterAnchor.addChild(titleModal);

  const titleStack = new VStack({ gap: 10, padding: 20, align: 'center' });
  titleModal.content.addChild(titleStack);

  const titleHeading = new PIXI.BitmapText({
    text: 'RIFTBLADE',
    style: { fontFamily: 'sans-serif', fontSize: 34, fontWeight: 'bold', fill: 0xfef3c7 },
  });
  const titleSub = new PIXI.BitmapText({
    text: 'SUNLIT SUNKEN CITADEL  |  3D ACTION RPG',
    style: { fontFamily: 'sans-serif', fontSize: 12, fontWeight: 'bold', fill: 0x38f2ff },
  });
  const titleBestText = new PIXI.BitmapText({
    text: 'Throw. Tether. Warp-Strike. Master Chrono-Break.',
    style: { fontFamily: 'sans-serif', fontSize: 12, fill: 0xcbd5e1 },
  });

  const playButton = new UiButton({
    label: 'PLAY NEW RUN',
    width: 240,
    height: 44,
    radius: 8,
    fillColor: 0x0e7490,
    hoverColor: 0x0891b2,
    activeColor: 0x155e75,
    borderColor: 0x38f2ff,
    focusBorderColor: 0xfef08a,
    textStyle: { fontFamily: 'sans-serif', fontSize: 15, fontWeight: 'bold', fill: 0xffffff },
    audio,
    clickSfx: 'ui_click',
    hoverSfx: 'ui_hover',
    onClick: () => callbacks.onStartNewRun(),
  });

  const continueButton = new UiButton({
    label: 'CONTINUE SAVED RUN',
    width: 240,
    height: 38,
    radius: 8,
    fillColor: 0x1e293b,
    hoverColor: 0x334155,
    activeColor: 0x0f172a,
    borderColor: 0xc9a35a,
    focusBorderColor: 0x38f2ff,
    textStyle: { fontFamily: 'sans-serif', fontSize: 13, fontWeight: 'bold', fill: 0xfef3c7 },
    audio,
    clickSfx: 'ui_click',
    hoverSfx: 'ui_hover',
    onClick: () => callbacks.onContinueRun(),
  });
  continueButton.visible = false;

  const titleControlsText = new PIXI.BitmapText({
    text: 'WASD Move  |  LMB/J Slash & Hold Cleave\nRMB/K Throw / Recall-Rip  |  Q Warp-Strike\nSPACE Dash (Chrono-Break)  |  F Flask  |  E Shrine',
    style: {
      fontFamily: 'sans-serif',
      fontSize: 11,
      fill: 0x94a3b8,
      align: 'center',
    },
  });

  titleStack.addChild(
    titleHeading,
    titleSub,
    titleBestText,
    playButton,
    continueButton,
    titleControlsText,
  );

  // ── 7b. 1-of-3 Rune Shrine Choice Modal ─────────────────────────────────
  const shrineModal = new UiPanel({
    width: 750,
    height: 300,
    radius: 12,
    fillColor: 0x0b1222,
    fillAlpha: 0.92,
    borderColor: 0x38f2ff,
    borderWidth: 2,
    blockPointer: true,
    label: 'modal_shrine',
  });
  shrineModal.visible = false;
  modalCenterAnchor.addChild(shrineModal);

  const shrineHeader = new PIXI.BitmapText({
    text: 'RUNE SHRINE — CLAIM ONE RELIC',
    style: { fontFamily: 'sans-serif', fontSize: 20, fontWeight: 'bold', fill: 0xfef3c7 },
  });
  shrineHeader.anchor.set(0.5, 0);
  shrineHeader.position.set(375, 16);

  const shrineSub = new PIXI.BitmapText({
    text: 'Restores 35% HP & +1 Flask. Click a card or press [1] [2] [3].',
    style: { fontFamily: 'sans-serif', fontSize: 12, fill: 0x94a3b8 },
  });
  shrineSub.anchor.set(0.5, 0);
  shrineSub.position.set(375, 44);
  shrineModal.content.addChild(shrineHeader, shrineSub);

  const shrineCardsRow = new HStack({ gap: 14, padding: 0, align: 'center' });
  shrineCardsRow.position.set(22, 74);
  shrineModal.content.addChild(shrineCardsRow);

  const createShrineCard = (choiceIndex: 0 | 1 | 2): ShrineCardWidget => {
    const container = new PIXI.Container();
    container.eventMode = 'static';
    container.cursor = 'pointer';
    const bg = new PIXI.Graphics();
    const accentBar = new PIXI.Graphics();

    const keyText = new PIXI.BitmapText({
      text: `[${choiceIndex + 1}]`,
      style: { fontFamily: 'sans-serif', fontSize: 12, fontWeight: 'bold', fill: 0x38f2ff },
    });
    keyText.anchor.set(0.5, 0);

    const titleText = new PIXI.BitmapText({
      text: 'RUNE',
      style: { fontFamily: 'sans-serif', fontSize: 15, fontWeight: 'bold', fill: 0xfef3c7 },
    });
    titleText.anchor.set(0.5, 0);

    const descText = new PIXI.BitmapText({
      text: '',
      style: { fontFamily: 'sans-serif', fontSize: 11, fill: 0xe2e8f0, align: 'center' },
    });
    descText.anchor.set(0.5, 0);

    container.addChild(bg, accentBar, keyText, titleText, descText);

    const card: ShrineCardWidget = {
      container,
      bg,
      accentBar,
      keyText,
      titleText,
      descText,
      runeId: 'twin_echo',
      accent: 0x38bdf8,
      focused: false,
      hovered: false,
      width: 226,
      height: 198,
      redraw() {
        const w = card.width;
        const h = card.height;
        const fill = card.hovered || card.focused ? 0x16243d : 0x111a2e;
        const border = card.focused ? 0xfef08a : card.hovered ? 0x38f2ff : card.accent;
        bg.clear()
          .roundRect(0, 0, w, h, 8)
          .fill({ color: fill, alpha: 0.96 })
          .stroke({ color: border, width: card.focused || card.hovered ? 2.5 : 1.5 });
        accentBar.clear().roundRect(12, 10, w - 24, 5, 3).fill(card.accent);
        keyText.position.set(w * 0.5, 24);
        titleText.position.set(w * 0.5, 48);
        descText.position.set(w * 0.5, 84);
        container.hitArea = new PIXI.Rectangle(0, 0, w, h);
      },
    };

    container.on('pointerover', () => {
      card.hovered = true;
      card.redraw();
      audio.play('ui_hover', { channel: 'ui' });
    });
    container.on('pointerout', () => {
      card.hovered = false;
      card.redraw();
    });
    container.on('pointertap', () => {
      callbacks.onPickRune(choiceIndex);
    });
    card.redraw();
    shrineCardsRow.addChild(container);
    return card;
  };

  const shrineCards: readonly [ShrineCardWidget, ShrineCardWidget, ShrineCardWidget] = [
    createShrineCard(0),
    createShrineCard(1),
    createShrineCard(2),
  ];

  // ── 7c. Pause Menu Modal ────────────────────────────────────────────────
  const isDesktop = isDesktopRuntime();
  const pauseModal = new UiPanel({
    width: 410,
    height: isDesktop ? 448 : 402,
    radius: 12,
    fillColor: 0x0b1222,
    fillAlpha: 0.92,
    borderColor: 0xd4a85a,
    borderWidth: 2,
    blockPointer: true,
    label: 'modal_pause',
  });
  pauseModal.visible = false;
  modalCenterAnchor.addChild(pauseModal);

  const pauseStack = new VStack({ gap: 9, padding: 18, align: 'center' });
  pauseModal.content.addChild(pauseStack);

  const pauseHeading = new PIXI.BitmapText({
    text: 'PAUSED',
    style: { fontFamily: 'sans-serif', fontSize: 22, fontWeight: 'bold', fill: 0xfef3c7 },
  });
  const pauseStatusText = new PIXI.BitmapText({
    text: '',
    style: { fontFamily: 'sans-serif', fontSize: 11, fontWeight: 'bold', fill: 0x34d399 },
  });

  const makePauseBtn = (label: string, onClick: () => void, accent = 0x475569): UiButton =>
    new UiButton({
      label,
      width: 280,
      height: 36,
      radius: 7,
      fillColor: 0x162238,
      hoverColor: 0x243656,
      activeColor: 0x0f172a,
      borderColor: accent,
      focusBorderColor: 0x38f2ff,
      textStyle: { fontFamily: 'sans-serif', fontSize: 13, fontWeight: 'bold', fill: 0xf8fafc },
      audio,
      clickSfx: 'ui_click',
      hoverSfx: 'ui_hover',
      onClick,
    });

  const resumeBtn = makePauseBtn('RESUME', () => callbacks.onResume(), 0x38f2ff);
  const saveBtn = makePauseBtn('SAVE CHECKPOINT', () => callbacks.onSaveCheckpoint(), 0xc9a35a);
  const restartBtn = makePauseBtn('RESTART RUN', () => callbacks.onRestartRun());

  const volRow = new HStack({ gap: 12, padding: 0, align: 'center' });
  const volLabel = new PIXI.BitmapText({
    text: 'VOLUME 80%',
    style: { fontFamily: 'sans-serif', fontSize: 12, fontWeight: 'bold', fill: 0xe2e8f0 },
  });
  const volSlider = new UiSlider({
    min: 0,
    max: 1,
    value: 0.8,
    step: 0.05,
    width: 156,
    height: 24,
    accessibleTitle: 'Master Volume',
    onChange: (val) => {
      volLabel.text = `VOLUME ${Math.round(val * 100)}%`;
      callbacks.onMasterVolumeChange(val);
    },
  });
  volRow.addChild(volLabel, volSlider);
  volRow.layout();

  const muteToggle = new UiToggle({
    label: 'Mute Audio (M)',
    checked: false,
    width: 280,
    height: 28,
    textStyle: { fontFamily: 'sans-serif', fontSize: 12, fill: 0xe2e8f0 },
    onChange: (checked) => callbacks.onMuteToggle(checked),
  });

  const reducedMotionToggle = new UiToggle({
    label: 'Reduced Motion (V)',
    checked: accessibility.getState().reducedMotion,
    width: 280,
    height: 28,
    textStyle: { fontFamily: 'sans-serif', fontSize: 12, fill: 0xe2e8f0 },
    onChange: (checked) => callbacks.onReducedMotionToggle(checked),
  });

  const diagnosticsBtn = makePauseBtn('COPY DIAGNOSTICS', () => callbacks.onCopyDiagnostics());
  const quitDesktopBtn = isDesktop
    ? makePauseBtn('QUIT TO DESKTOP', () => callbacks.onQuitDesktop?.(), 0xef4444)
    : null;

  pauseStack.addChild(
    pauseHeading,
    resumeBtn,
    saveBtn,
    restartBtn,
    volRow,
    muteToggle,
    reducedMotionToggle,
    diagnosticsBtn,
  );
  if (quitDesktopBtn) {
    pauseStack.addChild(quitDesktopBtn);
  }
  pauseStack.addChild(pauseStatusText);

  // ── 7d. Victory & Defeat Run Summary Modal ──────────────────────────────
  const endModal = new UiPanel({
    width: 470,
    height: 368,
    radius: 12,
    fillColor: 0x0b1222,
    fillAlpha: 0.92,
    borderColor: 0xd4a85a,
    borderWidth: 2,
    blockPointer: true,
    label: 'modal_end',
  });
  endModal.visible = false;
  modalCenterAnchor.addChild(endModal);

  const endStack = new VStack({ gap: 10, padding: 20, align: 'center' });
  endModal.content.addChild(endStack);

  const endHeading = new PIXI.BitmapText({
    text: 'VICTORY',
    style: { fontFamily: 'sans-serif', fontSize: 26, fontWeight: 'bold', fill: 0xfde047 },
  });
  const endSubtitle = new PIXI.BitmapText({
    text: 'The Rift Warden has fallen.',
    style: { fontFamily: 'sans-serif', fontSize: 13, fill: 0xcbd5e1 },
  });
  const endStatsText = new PIXI.BitmapText({
    text: '',
    style: { fontFamily: 'sans-serif', fontSize: 13, fill: 0xf8fafc, align: 'center' },
  });
  const endRunesText = new PIXI.BitmapText({
    text: '',
    style: { fontFamily: 'sans-serif', fontSize: 11, fontWeight: 'bold', fill: 0x67e8f9 },
  });

  const endButtonsRow = new HStack({ gap: 14, padding: 4, align: 'center' });
  const endReplayBtn = new UiButton({
    label: 'PLAY AGAIN (R)',
    width: 190,
    height: 40,
    radius: 8,
    fillColor: 0x0e7490,
    hoverColor: 0x0891b2,
    activeColor: 0x155e75,
    borderColor: 0x38f2ff,
    focusBorderColor: 0xfef08a,
    textStyle: { fontFamily: 'sans-serif', fontSize: 14, fontWeight: 'bold', fill: 0xffffff },
    audio,
    clickSfx: 'ui_click',
    hoverSfx: 'ui_hover',
    onClick: () => callbacks.onRestartRun(),
  });
  const endTitleBtn = new UiButton({
    label: 'TITLE SCREEN',
    width: 165,
    height: 40,
    radius: 8,
    fillColor: 0x1e293b,
    hoverColor: 0x334155,
    activeColor: 0x0f172a,
    borderColor: 0xc9a35a,
    focusBorderColor: 0x38f2ff,
    textStyle: { fontFamily: 'sans-serif', fontSize: 13, fontWeight: 'bold', fill: 0xfef3c7 },
    audio,
    clickSfx: 'ui_click',
    hoverSfx: 'ui_hover',
    onClick: () => callbacks.onReturnToTitle(),
  });
  endButtonsRow.addChild(endReplayBtn, endTitleBtn);
  endButtonsRow.layout();

  endStack.addChild(endHeading, endSubtitle, endStatsText, endRunesText, endButtonsRow);

  // ── 8. Responsive Layout Manager (`800x600` & `1280x720+`) ──────────────
  let viewportW = renderer.width;
  let viewportH = renderer.height;

  const centerPanel = (panel: UiPanel): void => {
    panel.position.set(-panel.uiWidth * 0.5, -panel.uiHeight * 0.5);
  };

  const layoutTitleModal = (): void => {
    const titleMetrics = titleStack.layout();
    const titleW = Math.min(viewportW - 32, Math.max(430, titleMetrics.width));
    const titleH = Math.min(viewportH - 32, Math.max(296, titleMetrics.height + 6));
    titleModal.resize(titleW, titleH);
    titleStack.position.set((titleW - titleMetrics.width) * 0.5, (titleH - titleMetrics.height) * 0.5);
    titleModal.position.set(-titleW * 0.5, -titleH * 0.62);
    if (activeFlow === 'Title') {
      focusManager.syncFocusRing();
    }
  };

  const layoutPauseModal = (): void => {
    const pauseMetrics = pauseStack.layout();
    const pauseW = Math.min(viewportW - 32, Math.max(390, pauseMetrics.width + 16));
    const pauseH = Math.min(viewportH - 28, pauseMetrics.height + 10);
    pauseModal.resize(pauseW, pauseH);
    pauseStack.position.set((pauseW - pauseMetrics.width) * 0.5, (pauseH - pauseMetrics.height) * 0.5);
    centerPanel(pauseModal);
    if (activeFlow === 'Paused') {
      focusManager.syncFocusRing();
    }
  };

  const layoutEndModal = (): void => {
    const endMetrics = endStack.layout();
    const endW = Math.min(viewportW - 32, Math.max(440, endMetrics.width + 24));
    const endH = Math.min(viewportH - 32, Math.max(330, endMetrics.height + 16));
    endModal.resize(endW, endH);
    endStack.position.set((endW - endMetrics.width) * 0.5, (endH - endMetrics.height) * 0.5);
    centerPanel(endModal);
    if (activeFlow === 'Victory' || activeFlow === 'Defeat') {
      focusManager.syncFocusRing();
    }
  };

  const layoutTopCenterStack = (): void => {
    const m = topCenterStack.layout();
    topCenterStack.position.set(-m.width * 0.5, 0);
  };

  const applyLayout = (width: number, height: number): void => {
    viewportW = Math.max(320, width);
    viewportH = Math.max(240, height);
    const compact = viewportW < 960 || viewportH < 660;

    topLeftAnchor.layout(viewportW, viewportH);
    topCenterAnchor.layout(viewportW, viewportH);
    topRightAnchor.layout(viewportW, viewportH);
    bottomCenterAnchor.layout(viewportW, viewportH);
    modalCenterAnchor.layout(viewportW, viewportH);

    // Top-center stack centered on anchor
    const bossWidth = compact ? 316 : 420;
    bossPanel.resize(bossWidth, 66);
    bossNameText.position.set(bossWidth * 0.5, 6);
    bossHpBar.position.set((bossWidth - 316) * 0.5, 24);
    bossPoiseBar.position.set((bossWidth - 316) * 0.5, 47);

    layoutTopCenterStack();

    // Bottom-center ability dock responsive sizing
    const tileW = compact ? 120 : 138;
    const tileH = compact ? 54 : 58;
    dockHStack.gap = compact ? 6 : 10;
    for (const tile of dockTiles) {
      tile.panel.resize(tileW, tileH);
      tile.keyText.position.set(tileW * 0.5, 7);
      tile.nameText.position.set(tileW * 0.5, compact ? 20 : 22);
      tile.subText.position.set(tileW * 0.5, compact ? 36 : 39);
      tile.lastHighlight = !tile.lastHighlight; // force accent bar redraw at new width
    }
    const dockMetrics = dockHStack.layout();
    dockHStack.position.set(-dockMetrics.width * 0.5, -dockMetrics.height);

    // Scrim covers full viewport
    modalScrim.clear().rect(0, 0, viewportW, viewportH).fill({ color: 0x050a14, alpha: 0.58 });
    modalScrim.hitArea = new PIXI.Rectangle(0, 0, viewportW, viewportH);

    // Title modal (positioned slightly above center so Hero stands unobstructed in sunlit foreground)
    layoutTitleModal();

    // Shrine choice modal (fits cleanly inside 800x600!)
    const shrineW = Math.min(viewportW - 24, compact ? 736 : 820);
    const shrineH = compact ? 290 : 308;
    shrineModal.resize(shrineW, shrineH);
    shrineHeader.position.set(shrineW * 0.5, 16);
    shrineSub.position.set(shrineW * 0.5, 44);
    const cardGap = compact ? 10 : 16;
    const cardW = Math.floor((shrineW - 40 - cardGap * 2) / 3);
    const cardH = shrineH - 96;
    shrineCardsRow.gap = cardGap;
    for (const c of shrineCards) {
      c.width = cardW;
      c.height = cardH;
      c.redraw();
    }
    const rowMetrics = shrineCardsRow.layout();
    shrineCardsRow.position.set((shrineW - rowMetrics.width) * 0.5, 74);
    centerPanel(shrineModal);

    // Pause & End modals
    layoutPauseModal();
    layoutEndModal();

    focusManager.syncFocusRing();
  };

  // ── 9. Focus Registration Per Flow State ────────────────────────────────
  let activeFlow: GameFlowStateName | null = null;
  let hasContinueSave = false;
  let profileStats: RiftbladeProfileStats = {
    runsStarted: 0,
    runsWon: 0,
    bestRunSeconds: null,
    totalKills: 0,
    totalChronoBreaks: 0,
    totalPoiseBreaks: 0,
  };
  let activeFocusUnregisters: (() => void)[] = [];

  const clearModalFocus = (): void => {
    for (const unreg of activeFocusUnregisters) {
      unreg();
    }
    activeFocusUnregisters = [];
    focusManager.blur();
  };

  const syncModalFlow = (flow: GameFlowStateName): void => {
    if (activeFlow === flow) return;
    activeFlow = flow;
    clearModalFocus();

    gameplayHud.visible = flow === 'Playing';
    worldBarsLayer.visible = flow === 'Playing';
    titleModal.visible = flow === 'Title';
    shrineModal.visible = flow === 'ShrineChoice';
    pauseModal.visible = flow === 'Paused';
    endModal.visible = flow === 'Victory' || flow === 'Defeat';
    modalScrim.visible = flow === 'Paused' || flow === 'ShrineChoice' || flow === 'Victory' || flow === 'Defeat';

    if (flow === 'Title') {
      continueButton.visible = hasContinueSave;
      activeFocusUnregisters.push(focusManager.register(playButton));
      if (hasContinueSave) {
        activeFocusUnregisters.push(focusManager.register(continueButton));
      }
      applyLayout(viewportW, viewportH);
      focusManager.focusIndex(0);
    } else if (flow === 'ShrineChoice') {
      for (let i = 0; i < 3; i++) {
        const idx = i as 0 | 1 | 2;
        const card = shrineCards[idx];
        activeFocusUnregisters.push(
          focusManager.register({
            id: `shrine_choice_${idx}`,
            container: card.container,
            accessibleTitle: `Claim Rune ${idx + 1}`,
            onFocus: () => {
              card.focused = true;
              card.redraw();
            },
            onBlur: () => {
              card.focused = false;
              card.redraw();
            },
            onActivate: () => callbacks.onPickRune(idx),
          }),
        );
      }
      applyLayout(viewportW, viewportH);
      focusManager.focusIndex(0);
    } else if (flow === 'Paused') {
      pauseStatusText.text = '';
      activeFocusUnregisters.push(
        focusManager.register(resumeBtn),
        focusManager.register(saveBtn),
        focusManager.register(restartBtn),
        focusManager.register(volSlider),
        focusManager.register(muteToggle),
        focusManager.register(reducedMotionToggle),
        focusManager.register(diagnosticsBtn),
      );
      if (quitDesktopBtn) {
        activeFocusUnregisters.push(focusManager.register(quitDesktopBtn));
      }
      applyLayout(viewportW, viewportH);
      focusManager.focusIndex(0);
    } else if (flow === 'Victory' || flow === 'Defeat') {
      activeFocusUnregisters.push(
        focusManager.register(endReplayBtn),
        focusManager.register(endTitleBtn),
      );
      applyLayout(viewportW, viewportH);
      focusManager.focusIndex(0);
    }
  };

  // Detect active input device (keyboard vs steamdeck/xbox/playstation/switch)
  const syncInputDevice = (lastInputDevice: ViewStateSnapshot['lastInputDevice']): void => {
    if (lastInputDevice === 'gamepad') {
      let gamepadId = '';
      if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
        const pads = navigator.getGamepads();
        for (const pad of pads) {
          if (pad && pad.connected) {
            gamepadId = pad.id;
            break;
          }
        }
      }
      const detected = detectGamepadPromptDevice(gamepadId, { isSteamDeck: isSteamDeckHint });
      if (promptResolver.getDevice() !== detected) {
        promptResolver.setDevice(detected);
      }
    } else if (lastInputDevice === 'desktop') {
      if (promptResolver.getDevice() !== 'keyboard') {
        promptResolver.setDevice('keyboard');
      }
    }
  };

  const refreshTitleProfileLine = (): void => {
    const nextLine =
      profileStats.runsStarted > 0
        ? `Victories: ${profileStats.runsWon}  |  Best Time: ${profileStats.bestRunSeconds !== null ? formatDuration(profileStats.bestRunSeconds) : '--:--'}  |  Total Kills: ${profileStats.totalKills}`
        : 'Throw. Tether. Warp-Strike. Master Chrono-Break.';
    if (titleBestText.text !== nextLine) {
      titleBestText.text = nextLine;
      layoutTitleModal();
    }
  };

  const unsubResize = renderer.onResize(applyLayout);
  const unsubAccess = accessibility.onChange((state) => {
    reducedMotionToggle.setChecked(state.reducedMotion, true);
  });

  applyLayout(viewportW, viewportH);

  let lastTopCenterVisibilityMask = -1;
  let lastZoneBannerLabel = '';
  let lastEndLayoutKey = '';
  let lastTitleControlsLabel = '';

  return {
    update(snapshot): void {
      syncInputDevice(snapshot.lastInputDevice);
      syncModalFlow(snapshot.flow);

      const pAttack = promptResolver.resolve('attack').glyph;
      const pThrow = promptResolver.resolve('riftThrow').glyph;
      const pWarp = promptResolver.resolve('warpStrike').glyph;
      const pDash = promptResolver.resolve('dash').glyph;
      const pFlask = promptResolver.resolve('flask').glyph;
      const pInteract = promptResolver.resolve('interact').glyph;
      const pPause = promptResolver.resolve('pause').glyph;

      if (snapshot.flow === 'Playing') {
        const h = snapshot.hero;
        const b = snapshot.blade;

        // Top-Left Hero Vitals
        heroHeaderText.text = `LV ${h.level}   ATK ${Math.round(h.attackPower)}${h.chronoCritReady ? '   [CRIT]' : ''}`;
        hpBar.setValue(h.maxHp > 0 ? h.hp / h.maxHp : 0, `${Math.ceil(h.hp)} / ${Math.round(h.maxHp)}`);
        aetherBar.setValue(
          h.maxAether > 0 ? h.aether / h.maxAether : 0,
          `AETHER ${Math.floor(h.aether)} / ${Math.round(h.maxAether)}`,
        );
        xpBar.setValue(h.xpToNext > 0 ? h.xp / h.xpToNext : 0);

        const dashPips = `${'◆'.repeat(h.dashCharges)}${'◇'.repeat(Math.max(0, h.maxDashCharges - h.dashCharges))}`;
        const flaskPct = Math.floor(Math.min(1, h.flaskProgress) * 100);
        heroSubRow.text = `DASH ${dashPips}   FLASK ${h.flaskCharges}/${h.maxFlaskCharges}${h.flaskCharges < h.maxFlaskCharges ? ` (${flaskPct}%)` : ''}`;

        if (h.runes.length > 0) {
          heroRunesText.text = `RUNES: ${h.runes.map((r) => RUNE_CATALOG[r].shortTag).join(' · ')}`;
          heroRunesText.visible = true;
        } else {
          heroRunesText.text = '';
          heroRunesText.visible = false;
        }

        // Top-Center Zone Banner, Chrono Bar & Boss Bar (zone-relative 1-based waves)
        const zoneName = ZONE_LABELS[snapshot.currentZone];
        let waveSuffix = '';
        if (snapshot.currentZone === 'causeway') {
          waveSuffix =
            snapshot.highestZoneUnlocked !== 'causeway'
              ? ' — CLEARED'
              : ` — WAVE ${Math.max(1, Math.min(2, snapshot.waveIndex))} / 2`;
        } else if (snapshot.currentZone === 'cloister') {
          waveSuffix =
            snapshot.highestZoneUnlocked === 'sanctum'
              ? ' — CLEARED'
              : ` — WAVE ${Math.max(1, Math.min(2, snapshot.waveIndex - 2))} / 2`;
        } else if (snapshot.boss.active) {
          waveSuffix = ` — PHASE ${snapshot.boss.phase}`;
        }
        const nextBannerLabel = `${zoneName}${waveSuffix}`;
        if (nextBannerLabel !== lastZoneBannerLabel) {
          lastZoneBannerLabel = nextBannerLabel;
          zoneText.text = nextBannerLabel;
          const nextZoneW = Math.max(264, Math.ceil(zoneText.width + 36));
          if (Math.abs(zonePanel.uiWidth - nextZoneW) > 2) {
            zonePanel.resize(nextZoneW, 32);
          }
          zoneText.position.set(zonePanel.uiWidth * 0.5, 16);
          layoutTopCenterStack();
        }
        pauseHintText.text = `[${pPause}] PAUSE`;

        chronoPanel.visible = snapshot.chrono.active;
        if (snapshot.chrono.active) {
          chronoBar.setValue(snapshot.chrono.remainingRatio, 'CHRONO-BREAK');
        }

        bossPanel.visible = snapshot.boss.active;
        if (snapshot.boss.active) {
          const boss = snapshot.boss;
          bossNameText.text =
            boss.phase === 2 ? 'THE RIFT WARDEN  —  PHASE II' : 'THE RIFT WARDEN';
          bossHpBar.setValue(
            boss.maxHp > 0 ? boss.hp / boss.maxHp : 0,
            `${Math.ceil(boss.hp)} / ${Math.round(boss.maxHp)}`,
          );
          bossPoiseBar.setValue(
            boss.maxPoise > 0 ? boss.poise / boss.maxPoise : 0,
            boss.staggered ? 'STAGGERED — EXECUTE!' : `POISE ${Math.ceil(boss.poise)}`,
          );
        }

        const visMask = (chronoPanel.visible ? 1 : 0) | (bossPanel.visible ? 2 : 0);
        if (visMask !== lastTopCenterVisibilityMask) {
          lastTopCenterVisibilityMask = visMask;
          layoutTopCenterStack();
        }

        // Bottom-Center Dynamic Ability Dock
        const tAttack = dockTiles[0]!;
        tAttack.keyText.text = `[${pAttack}]`;
        tAttack.nameText.text = h.action === 'Charging' ? 'CHARGING CLEAVE' : 'RIFT SLASH';
        tAttack.subText.text =
          h.action === 'Charging'
            ? `CHARGE ${Math.round(h.chargeRatio * 100)}%`
            : h.chronoCritReady
              ? 'RIFT CRIT READY'
              : 'HOLD: CLEAVE';
        updateAbilityTileStyle(tAttack, h.action === 'Charging' || h.chronoCritReady, true);

        const tBlade = dockTiles[1]!;
        const bladePlantedOrOut = b.state !== 'Stowed';
        tBlade.keyText.text = `[${pThrow}]`;
        tBlade.nameText.text = bladePlantedOrOut ? 'RECALL-RIP' : 'THROW BLADE';
        tBlade.subText.text = bladePlantedOrOut
          ? b.tetheredCount > 0
            ? `RIP x${b.tetheredCount} TETHER`
            : `ANCHOR ${Math.round(b.remainingRatio * 100)}%`
          : b.canThrow
            ? '12 AETHER'
            : 'RECHARGING';
        updateAbilityTileStyle(tBlade, bladePlantedOrOut, bladePlantedOrOut || b.canThrow);

        const tWarp = dockTiles[2]!;
        tWarp.keyText.text = `[${pWarp}]`;
        tWarp.nameText.text = b.state === 'Planted' ? 'WARP-STRIKE' : 'RIFT LUNGE';
        tWarp.subText.text =
          b.state === 'Planted'
            ? b.canWarp
              ? 'BLINK + NOVA'
              : 'COOLDOWN'
            : b.canWarp
              ? 'DASH STRIKE'
              : 'COOLDOWN';
        updateAbilityTileStyle(tWarp, b.state === 'Planted' && b.canWarp, b.canWarp);

        const tDash = dockTiles[3]!;
        tDash.keyText.text = `[${pDash}]`;
        tDash.nameText.text = 'RIFT DASH';
        tDash.subText.text = `${h.dashCharges} / ${h.maxDashCharges} READY`;
        updateAbilityTileStyle(tDash, snapshot.chrono.active, h.dashCharges > 0);

        const tFlask = dockTiles[4]!;
        tFlask.keyText.text = `[${pFlask}]`;
        tFlask.nameText.text = 'AETHER FLASK';
        tFlask.subText.text = h.flaskCharges > 0 ? `${h.flaskCharges} LEFT` : `${flaskPct}% CHARGE`;
        updateAbilityTileStyle(tFlask, h.hp < h.maxHp * 0.45 && h.flaskCharges > 0, h.flaskCharges > 0);

        // World Micro-Bars for Non-Boss Enemies
        const liveEnemyIds = new Set<number>();
        for (const en of snapshot.enemies) {
          if (en.archetype === 'boss') continue;
          liveEnemyIds.add(en.id);
          const bar = getOrCreateEnemyBar(en.id, en.archetype);
          const w = en.archetype === 'sentinel' ? 66 : 56;
          const hpRatio = en.maxHp > 0 ? Math.max(0, Math.min(1, en.hp / en.maxHp)) : 0;
          const poiseRatio = en.maxPoise > 0 ? Math.max(0, Math.min(1, en.poise / en.maxPoise)) : 0;
          const tag = en.staggered ? 'STAGGER!' : en.tethered ? 'TETHERED' : '';

          if (Math.abs(hpRatio - bar.lastHpRatio) > 0.005) {
            bar.lastHpRatio = hpRatio;
            bar.hpFill.clear();
            if (hpRatio > 0) {
              bar.hpFill.rect(-w * 0.5, 0, w * hpRatio, 6).fill(0xe11d48);
            }
          }
          if (Math.abs(poiseRatio - bar.lastPoiseRatio) > 0.005) {
            bar.lastPoiseRatio = poiseRatio;
            bar.poiseFill.clear();
            if (poiseRatio > 0) {
              bar.poiseFill.rect(-w * 0.5, 8, w * poiseRatio, 3).fill(0xf59e0b);
            }
          }
          if (tag !== bar.lastTag) {
            bar.lastTag = tag;
            bar.tagText.text = tag;
            bar.tagText.tint = en.staggered ? 0xfacc15 : 0x38f2ff;
          }
        }
        for (const [id, bar] of enemyBars) {
          if (!liveEnemyIds.has(id)) {
            worldBarsLayer.untrack(bar.id, true);
            enemyBars.delete(id);
          }
        }

        // Contextual Shrine Interact Prompt (track/untrack cleanly so WorldLabelLayer never leaves it visible)
        let showShrinePrompt = false;
        if (snapshot.shrinePromptZone !== null) {
          const activeShrine = snapshot.shrines.find((s) => s.zone === snapshot.shrinePromptZone);
          if (activeShrine) {
            shrinePromptPos = { x: activeShrine.x, y: 3.35, z: activeShrine.z };
            shrinePromptText.text = `[${pInteract}] COMMUNE WITH RUNE SHRINE`;
            showShrinePrompt = true;
          }
        }
        if (showShrinePrompt && !shrinePromptTracked) {
          worldBarsLayer.track('shrine_prompt', shrinePromptContainer, () => shrinePromptPos);
          shrinePromptTracked = true;
        } else if (!showShrinePrompt && shrinePromptTracked) {
          worldBarsLayer.untrack('shrine_prompt', false);
          shrinePromptTracked = false;
        }

        worldBarsLayer.update(view3d);
      } else if (snapshot.flow === 'ShrineChoice') {
        const keys = [
          promptResolver.resolve('choice1').glyph,
          promptResolver.resolve('choice2').glyph,
          promptResolver.resolve('choice3').glyph,
        ];
        shrineSub.text = `Restores 35% HP & +1 Flask. Click a card or press [${keys[0]}] [${keys[1]}] [${keys[2]}].`;
        for (let i = 0; i < 3; i++) {
          const card = shrineCards[i]!;
          const runeId = snapshot.shrineChoices[i];
          if (runeId) {
            const meta = RUNE_CATALOG[runeId];
            card.container.visible = true;
            card.runeId = runeId;
            card.accent = meta.accent;
            card.keyText.text = `[${keys[i]}]`;
            card.titleText.text = meta.name;
            card.descText.text = meta.description;
            card.redraw();
          } else {
            card.container.visible = false;
          }
        }
      } else if (snapshot.flow === 'Victory' || snapshot.flow === 'Defeat') {
        const isVictory = snapshot.flow === 'Victory';
        const nextHeading = isVictory ? 'VICTORY — RIFT WARDEN FALLEN' : 'FALLEN IN THE CITADEL';
        const nextSubtitle = isVictory
          ? 'The Sunlit Sunken Citadel is reclaimed.'
          : `Defeated in ${ZONE_LABELS[snapshot.currentZone]}. Rise again, Riftblade.`;

        const st = snapshot.stats;
        const bestStr =
          profileStats.bestRunSeconds !== null ? formatDuration(profileStats.bestRunSeconds) : '--:--';
        const nextStats = [
          `Time: ${formatDuration(st.runDurationSec)}   |   Best Time: ${bestStr}`,
          `Level: ${snapshot.hero.level}   |   Kills: ${st.kills}`,
          `Chrono-Breaks: ${st.chronoBreaks}   |   Poise Breaks: ${st.poiseBreaks}`,
          `Rift Ruptures: ${st.riftRuptures}   |   Executions: ${st.executions}`,
          `Damage Dealt: ${Math.round(st.damageDealt)}   |   Damage Taken: ${Math.round(st.damageTaken)}`,
        ].join('\n');
        const nextRunes =
          snapshot.hero.runes.length > 0
            ? `Runes: ${snapshot.hero.runes.map((r) => RUNE_CATALOG[r].name).join('  ·  ')}`
            : 'Runes: None';

        const layoutKey = `${nextHeading}|${nextSubtitle}|${nextStats}|${nextRunes}`;
        if (layoutKey !== lastEndLayoutKey) {
          lastEndLayoutKey = layoutKey;
          endHeading.text = nextHeading;
          endHeading.tint = isVictory ? 0xfde047 : 0xf87171;
          endSubtitle.text = nextSubtitle;
          endStatsText.text = nextStats;
          endRunesText.text = nextRunes;
          endReplayBtn.setLabel(isVictory ? 'PLAY AGAIN (R)' : 'TRY AGAIN (R)');
          layoutEndModal();
        }
      } else if (snapshot.flow === 'Title') {
        const nextControls =
          promptResolver.getDevice() === 'keyboard'
            ? 'WASD Move  |  LMB/J Slash & Hold Cleave\nRMB/K Throw / Recall-Rip  |  Q Warp-Strike\nSPACE Dash (Chrono-Break)  |  F Flask  |  E Shrine'
            : `LS Move  |  [${pAttack}] Slash & Hold Cleave\n[${pThrow}] Throw / Recall-Rip  |  [${pWarp}] Warp-Strike\n[${pDash}] Dash (Chrono-Break)  |  [${pFlask}] Flask  |  [${pInteract}] Shrine`;
        if (nextControls !== lastTitleControlsLabel) {
          lastTitleControlsLabel = nextControls;
          titleControlsText.text = nextControls;
          layoutTitleModal();
        }
      }

      if (activeFlow !== 'Playing') {
        focusManager.syncFocusRing();
      }
    },

    setHasContinueSave(hasSave): void {
      if (hasContinueSave === hasSave) return;
      hasContinueSave = hasSave;
      if (activeFlow === 'Title') {
        // Re-sync title focus buttons
        const prev = activeFlow;
        activeFlow = null;
        syncModalFlow(prev);
      }
    },

    setProfileStats(profile): void {
      profileStats = profile;
      refreshTitleProfileLine();
    },

    setAudioSettings(masterVolume, muted): void {
      volSlider.setValue(masterVolume, true);
      volLabel.text = `VOLUME ${Math.round(masterVolume * 100)}%`;
      muteToggle.setChecked(muted, true);
    },

    setStatusMessage(message): void {
      if (pauseStatusText.text !== message) {
        pauseStatusText.text = message;
        layoutPauseModal();
      }
    },

    handleModalKey(code, shiftKey): boolean {
      if (activeFlow === 'Playing' || activeFlow === null) return false;
      return focusManager.handleKey(code, shiftKey);
    },

    handleModalGamepad(buttons): boolean {
      if (activeFlow === 'Playing' || activeFlow === null) return false;
      return focusManager.handleGamepad(buttons);
    },

    getPromptDevice(): InputPromptDevice {
      return promptResolver.getDevice();
    },

    dispose(): void {
      clearModalFocus();
      focusManager.dispose();
      unsubResize();
      unsubAccess();
      worldBarsLayer.clear(true);
      if (!shrinePromptContainer.destroyed) {
        shrinePromptContainer.destroy({ children: true });
      }
      enemyBars.clear();
      hudRoot.removeFromParent();
      hudRoot.destroy({ children: true });
    },
  };
}
