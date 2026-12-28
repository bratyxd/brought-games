import { getDesktopBridge, isDesktopRuntime } from 'brought/core';
import {
  BitmapText,
  Container,
  Graphics,
  NineSliceSprite,
  Rectangle,
  Sprite,
  Text,
} from 'brought/render';
import type { UpgradeTrack } from '../data/schemas.ts';
import type { EmberkeepViewState, UiIntentPayload } from '../sim/index.ts';
import { PIXEL_BITMAP_FONT, type EmberkeepAtlas } from './assets.ts';
import {
  ARMOR_TIER_NAMES,
  BLADE_TIER_NAMES,
  DEFEAT_CAUSE_LABELS,
  formatElapsedTime,
  formatToast,
  INTERACT_LABELS,
  QUEST_OBJECTIVES,
  SATCHEL_TIER_NAMES,
  ZONE_TITLES,
} from './wording.ts';

interface StaticButton {
  readonly container: Container;
  readonly frame: NineSliceSprite;
  readonly label: Text;
  setLabel(text: string): void;
  setEnabled(enabled: boolean): void;
  setSize(w: number, h: number): void;
}

function createStaticButton(params: {
  readonly atlas: EmberkeepAtlas;
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly fontSize?: number;
  readonly fillColor?: number;
  readonly tint?: number;
  readonly onClick: () => void;
}): StaticButton {
  const { atlas, width, height, text, fontSize = 13, fillColor = 0xead4aa, tint = 0xffffff, onClick } = params;
  const container = new Container();
  container.eventMode = 'static';
  container.cursor = 'pointer';

  const frame = new NineSliceSprite({
    texture: atlas.frame('ui_panel_9slice'),
    leftWidth: 7,
    topHeight: 7,
    rightWidth: 7,
    bottomHeight: 7,
    width,
    height,
  });
  frame.tint = tint;
  container.addChild(frame);

  const label = new Text({
    text,
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize,
      fontWeight: 'bold',
      fill: fillColor,
      stroke: { color: 0x181425, width: 3 },
      padding: 2,
    },
  });
  label.anchor.set(0.5, 0.5);
  label.position.set(width * 0.5, height * 0.5);
  container.addChild(label);

  let enabled = true;
  let baseTint = tint;

  container.on('pointerover', () => {
    if (!enabled) return;
    frame.tint = 0xfeae34;
  });
  container.on('pointerout', () => {
    frame.tint = enabled ? baseTint : 0x5a6988;
  });
  container.on('pointertap', (e) => {
    e.stopPropagation();
    if (!enabled) return;
    onClick();
  });

  return {
    container,
    frame,
    label,
    setLabel(next: string): void {
      label.text = next;
    },
    setEnabled(next: boolean): void {
      enabled = next;
      container.cursor = next ? 'pointer' : 'default';
      frame.tint = next ? baseTint : 0x5a6988;
      label.alpha = next ? 1 : 0.6;
    },
    setSize(w: number, h: number): void {
      frame.width = w;
      frame.height = h;
      label.position.set(w * 0.5, h * 0.5);
      baseTint = tint;
    },
  };
}

export interface HudViewHandle {
  resize(screenWidth: number, screenHeight: number): void;
  update(
    state: EmberkeepViewState,
    settings: { readonly muted: boolean; readonly reducedMotion: boolean },
  ): void;
  dispose(): void;
}

export function createHudView(params: {
  readonly hudLayer: Container;
  readonly atlas: EmberkeepAtlas;
  readonly onUiIntent: (intent: UiIntentPayload) => void;
  readonly onFirstUserGesture: () => void;
}): HudViewHandle {
  const { hudLayer, atlas, onUiIntent, onFirstUserGesture } = params;

  const dispatch = (intent: UiIntentPayload) => {
    onFirstUserGesture();
    onUiIntent(intent);
  };

  // ── 1. IN-GAME HUD GROUP ───────────────────────────────────────────────
  const inGameGroup = new Container();
  hudLayer.addChild(inGameGroup);

  // Top-left Character Plate
  const statsPlate = new Container();
  inGameGroup.addChild(statsPlate);

  const statsBg = new NineSliceSprite({
    texture: atlas.frame('ui_panel_9slice'),
    leftWidth: 7,
    topHeight: 7,
    rightWidth: 7,
    bottomHeight: 7,
    width: 248,
    height: 82,
  });
  statsPlate.addChild(statsBg);

  const heartIcon = new Sprite(atlas.frame('icon_heart'));
  heartIcon.position.set(10, 10);
  heartIcon.scale.set(1.1);
  statsPlate.addChild(heartIcon);

  const hpBarBg = new Graphics().rect(34, 13, 136, 12).fill(0x181425).stroke({ color: 0x3a4466, width: 1 });
  const hpBarFill = new Graphics().rect(35, 14, 134, 10).fill(0xe43b44);
  statsPlate.addChild(hpBarBg, hpBarFill);

  const hpCounter = new BitmapText({
    text: '100/100',
    style: { fontFamily: PIXEL_BITMAP_FONT, fontSize: 12, fill: 0xffffff },
  });
  hpCounter.position.set(176, 12);
  statsPlate.addChild(hpCounter);

  const lvCounter = new BitmapText({
    text: 'LV 1',
    style: { fontFamily: PIXEL_BITMAP_FONT, fontSize: 12, fill: 0xfee761 },
  });
  lvCounter.position.set(12, 33);
  statsPlate.addChild(lvCounter);

  const xpBarBg = new Graphics().rect(54, 36, 116, 7).fill(0x181425).stroke({ color: 0x3a4466, width: 1 });
  const xpBarFill = new Graphics().rect(55, 37, 114, 5).fill(0x2ce8f5);
  statsPlate.addChild(xpBarBg, xpBarFill);

  const xpCounter = new BitmapText({
    text: '0/60',
    style: { fontFamily: PIXEL_BITMAP_FONT, fontSize: 11, fill: 0xc0cbdc },
  });
  xpCounter.position.set(176, 33);
  statsPlate.addChild(xpCounter);

  const goldIcon = new Sprite(atlas.frame('icon_gold'));
  goldIcon.position.set(10, 54);
  statsPlate.addChild(goldIcon);

  const goldCounter = new BitmapText({
    text: '0',
    style: { fontFamily: PIXEL_BITMAP_FONT, fontSize: 13, fill: 0xfee761 },
  });
  goldCounter.position.set(30, 55);
  statsPlate.addChild(goldCounter);

  // Clickable Potion badge
  const potionBtn = new Container();
  potionBtn.eventMode = 'static';
  potionBtn.cursor = 'pointer';
  potionBtn.position.set(92, 50);
  potionBtn.on('pointertap', (e) => {
    e.stopPropagation();
    dispatch({ _tag: 'usePotion' });
  });
  const potionBg = new Graphics()
    .roundRect(0, 0, 78, 24, 3)
    .fill(0x262b44)
    .stroke({ color: 0x5a6988, width: 1 });
  const potionIcon = new Sprite(atlas.frame('icon_potion'));
  potionIcon.position.set(4, 4);
  const potionCounter = new BitmapText({
    text: '2/2 [F]',
    style: { fontFamily: PIXEL_BITMAP_FONT, fontSize: 11, fill: 0xead4aa },
  });
  potionCounter.position.set(23, 6);
  potionBtn.addChild(potionBg, potionIcon, potionCounter);
  statsPlate.addChild(potionBtn);

  // Crypt Key badge
  const keyBadge = new Container();
  keyBadge.position.set(178, 50);
  const keyBg = new Graphics()
    .roundRect(0, 0, 58, 24, 3)
    .fill(0x181425)
    .stroke({ color: 0x3a4466, width: 1 });
  const keyIcon = new Sprite(atlas.frame('icon_key'));
  keyIcon.position.set(4, 4);
  const keyText = new BitmapText({
    text: 'KEY',
    style: { fontFamily: PIXEL_BITMAP_FONT, fontSize: 11, fill: 0x8b9bb4 },
  });
  keyText.position.set(23, 6);
  keyBadge.addChild(keyBg, keyIcon, keyText);
  statsPlate.addChild(keyBadge);

  // Top-center Zone & Quest Banner
  const topBanner = new Container();
  topBanner.eventMode = 'none';
  inGameGroup.addChild(topBanner);

  const zoneTitleText = new Text({
    text: 'Hearthglen Hamlet',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 16,
      fontWeight: 'bold',
      fill: 0xfee761,
      stroke: { color: 0x181425, width: 4 },
      padding: 2,
    },
  });
  zoneTitleText.anchor.set(0.5, 0);
  topBanner.addChild(zoneTitleText);

  const questLineText = new Text({
    text: QUEST_OBJECTIVES.find_key,
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 12,
      fontWeight: 'bold',
      fill: 0xead4aa,
      stroke: { color: 0x181425, width: 3 },
      align: 'center',
      wordWrap: true,
      wordWrapWidth: 560,
      padding: 2,
    },
  });
  questLineText.anchor.set(0.5, 0);
  questLineText.position.set(0, 22);
  topBanner.addChild(questLineText);

  // Boss HP Bar (shown only when Dark Warden is active)
  const bossBarGroup = new Container();
  bossBarGroup.eventMode = 'none';
  bossBarGroup.visible = false;
  topBanner.addChild(bossBarGroup);

  const bossNameText = new Text({
    text: 'THE DARK WARDEN',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 13,
      fontWeight: 'bold',
      fill: 0xfeae34,
      stroke: { color: 0x181425, width: 3 },
      padding: 2,
    },
  });
  bossNameText.anchor.set(0.5, 0);
  bossBarGroup.addChild(bossNameText);

  const bossBarBorder = new Graphics()
    .rect(-152, 18, 304, 14)
    .fill(0x181425)
    .stroke({ color: 0xfeae34, width: 2 });
  const bossBarFill = new Graphics().rect(-150, 20, 300, 10).fill(0xe43b44);
  const bossHpCounter = new BitmapText({
    text: '260/260',
    style: { fontFamily: PIXEL_BITMAP_FONT, fontSize: 10, fill: 0xffffff },
  });
  bossHpCounter.anchor.set(0.5, 0.5);
  bossHpCounter.position.set(0, 25);
  bossBarGroup.addChild(bossBarBorder, bossBarFill, bossHpCounter);

  // Top-right Controls Bar (Sound, Motion, Pause)
  const topRightGroup = new Container();
  inGameGroup.addChild(topRightGroup);

  const soundBtn = createStaticButton({
    atlas,
    width: 82,
    height: 28,
    text: 'SFX: ON',
    fontSize: 11,
    onClick: () => dispatch({ _tag: 'toggleMute' }),
  });
  const motionBtn = createStaticButton({
    atlas,
    width: 96,
    height: 28,
    text: 'FX: FULL',
    fontSize: 11,
    onClick: () => dispatch({ _tag: 'toggleReducedMotion' }),
  });
  motionBtn.container.position.set(88, 0);

  const pauseBtn = createStaticButton({
    atlas,
    width: 78,
    height: 28,
    text: 'PAUSE',
    fontSize: 11,
    onClick: () => dispatch({ _tag: 'togglePause' }),
  });
  pauseBtn.container.position.set(190, 0);
  topRightGroup.addChild(soundBtn.container, motionBtn.container, pauseBtn.container);

  // Bottom-center Toast + Interact Prompt + Compact Controls Footer
  const bottomGroup = new Container();
  inGameGroup.addChild(bottomGroup);

  const toastBg = new Graphics();
  toastBg.eventMode = 'none';
  const toastText = new Text({
    text: '',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 13,
      fontWeight: 'bold',
      fill: 0xfee761,
      stroke: { color: 0x181425, width: 3 },
      padding: 2,
    },
  });
  toastText.anchor.set(0.5, 0.5);
  const toastContainer = new Container();
  toastContainer.eventMode = 'none';
  toastContainer.visible = false;
  toastContainer.addChild(toastBg, toastText);
  bottomGroup.addChild(toastContainer);

  const interactBtn = createStaticButton({
    atlas,
    width: 248,
    height: 30,
    text: '[E] Interact',
    fontSize: 12,
    fillColor: 0x2ce8f5,
    onClick: () => dispatch({ _tag: 'interact' }),
  });
  interactBtn.container.visible = false;
  bottomGroup.addChild(interactBtn.container);

  const controlsFooter = new Text({
    text: 'WASD Move · Space/Click Slash · Shift/R-Click Shield/Parry · Q Dash · E Interact · F Potion · P Pause',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 11,
      fontWeight: 'bold',
      fill: 0xc0cbdc,
      stroke: { color: 0x181425, width: 3 },
      padding: 2,
    },
  });
  controlsFooter.anchor.set(0.5, 1);
  controlsFooter.eventMode = 'none';
  bottomGroup.addChild(controlsFooter);

  // ── 2. MODAL BACKDROP SCRIM (shared helper) ────────────────────────────
  const makeScrim = (alpha: number): Graphics => {
    const scrim = new Graphics();
    scrim.eventMode = 'static';
    scrim.on('pointerdown', (e) => e.stopPropagation());
    scrim.on('pointertap', (e) => e.stopPropagation());
    scrim.alpha = alpha;
    return scrim;
  };

  // ── 3. TITLE OVERLAY ───────────────────────────────────────────────────
  const titleOverlay = new Container();
  hudLayer.addChild(titleOverlay);

  const titleScrim = makeScrim(0.52);
  titleOverlay.addChild(titleScrim);

  const titleCard = new Container();
  titleOverlay.addChild(titleCard);

  const titlePanel = new NineSliceSprite({
    texture: atlas.frame('ui_panel_9slice'),
    leftWidth: 7,
    topHeight: 7,
    rightWidth: 7,
    bottomHeight: 7,
    width: 500,
    height: 256,
  });
  titleCard.addChild(titlePanel);

  const titleHeading = new Text({
    text: 'EMBERKEEP',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 40,
      fontWeight: 'bold',
      fill: 0xfee761,
      stroke: { color: 0x181425, width: 6 },
      letterSpacing: 3,
      padding: 4,
    },
  });
  titleHeading.anchor.set(0.5, 0);
  titleHeading.position.set(250, 22);
  titleCard.addChild(titleHeading);

  const titleTagline = new Text({
    text: 'Claim the Crypt Key, forge your steel, and fell the Dark Warden.',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 11.5,
      fontWeight: 'bold',
      fill: 0xead4aa,
      stroke: { color: 0x181425, width: 3 },
      wordWrap: true,
      wordWrapWidth: 472,
      align: 'center',
      padding: 2,
    },
  });
  titleTagline.anchor.set(0.5, 0);
  titleTagline.position.set(250, 80);
  titleCard.addChild(titleTagline);

  const playButton = createStaticButton({
    atlas,
    width: 196,
    height: 44,
    text: 'PLAY  [ENTER]',
    fontSize: 16,
    fillColor: 0xfee761,
    tint: 0xfeae34,
    onClick: () => dispatch({ _tag: 'startGame' }),
  });
  playButton.container.position.set(152, 126);
  titleCard.addChild(playButton.container);

  const titleKeys = new Text({
    text: 'WASD/Arrows Move · Space/L-Click Slash · Shift/R-Click Shield & Parry\nQ Dash · E Interact/Forge · F Potion · P Pause · M Mute · V Reduced Motion',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 10,
      fill: 0xc0cbdc,
      align: 'center',
      lineHeight: 16,
      padding: 2,
    },
  });
  titleKeys.anchor.set(0.5, 0);
  titleKeys.position.set(250, 192);
  titleCard.addChild(titleKeys);

  // ── 4. BLACKSMITH FORGE OVERLAY ────────────────────────────────────────
  const forgeOverlay = new Container();
  forgeOverlay.visible = false;
  hudLayer.addChild(forgeOverlay);

  const forgeScrim = makeScrim(0.62);
  forgeOverlay.addChild(forgeScrim);

  const forgePanelRoot = new Container();
  forgeOverlay.addChild(forgePanelRoot);

  const forgePanelBg = new NineSliceSprite({
    texture: atlas.frame('ui_panel_9slice'),
    leftWidth: 7,
    topHeight: 7,
    rightWidth: 7,
    bottomHeight: 7,
    width: 556,
    height: 318,
  });
  forgePanelRoot.addChild(forgePanelBg);

  const forgeHeader = new Text({
    text: 'BLACKSMITH FORGE',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 22,
      fontWeight: 'bold',
      fill: 0xfeae34,
      stroke: { color: 0x181425, width: 4 },
      padding: 2,
    },
  });
  forgeHeader.anchor.set(0.5, 0);
  forgeHeader.position.set(278, 16);
  forgePanelRoot.addChild(forgeHeader);

  const forgeGoldIcon = new Sprite(atlas.frame('icon_gold'));
  forgeGoldIcon.position.set(222, 46);
  const forgeGoldText = new BitmapText({
    text: 'GOLD: 0',
    style: { fontFamily: PIXEL_BITMAP_FONT, fontSize: 14, fill: 0xfee761 },
  });
  forgeGoldText.position.set(244, 47);
  forgePanelRoot.addChild(forgeGoldIcon, forgeGoldText);

  interface ForgeCardRefs {
    readonly track: UpgradeTrack;
    readonly tierText: Text;
    readonly bonusText: Text;
    readonly buyBtn: StaticButton;
  }

  const forgeCards: ForgeCardRefs[] = [];
  const cardDefs: ReadonlyArray<{
    readonly track: UpgradeTrack;
    readonly keyHint: string;
    readonly title: string;
    readonly icon: string;
    readonly bonus: string;
  }> = [
    { track: 'blade', keyHint: '[1]', title: 'BLADE', icon: 'icon_sword', bonus: '+4 Attack Power' },
    { track: 'armor', keyHint: '[2]', title: 'ARMOR', icon: 'icon_shield', bonus: '+20 Max HP, +1 Armor' },
    { track: 'satchel', keyHint: '[3]', title: 'SATCHEL', icon: 'icon_potion', bonus: '+1 Potion, +15 Heal' },
  ];

  cardDefs.forEach((def, idx) => {
    const card = new Container();
    card.position.set(18 + idx * 176, 76);
    forgePanelRoot.addChild(card);

    const bg = new NineSliceSprite({
      texture: atlas.frame('ui_panel_9slice'),
      leftWidth: 7,
      topHeight: 7,
      rightWidth: 7,
      bottomHeight: 7,
      width: 166,
      height: 174,
    });
    card.addChild(bg);

    const icon = new Sprite(atlas.frame(def.icon));
    icon.scale.set(2);
    icon.anchor.set(0.5, 0);
    icon.position.set(83, 14);
    card.addChild(icon);

    const heading = new Text({
      text: `${def.keyHint} ${def.title}`,
      style: {
        fontFamily: '"Courier New", Courier, monospace',
        fontSize: 13,
        fontWeight: 'bold',
        fill: 0xfee761,
        stroke: { color: 0x181425, width: 3 },
        padding: 2,
      },
    });
    heading.anchor.set(0.5, 0);
    heading.position.set(83, 52);
    card.addChild(heading);

    const tierText = new Text({
      text: 'Tier 0',
      style: {
        fontFamily: '"Courier New", Courier, monospace',
        fontSize: 11,
        fill: 0xead4aa,
        align: 'center',
        padding: 2,
      },
    });
    tierText.anchor.set(0.5, 0);
    tierText.position.set(83, 74);
    card.addChild(tierText);

    const bonusText = new Text({
      text: def.bonus,
      style: {
        fontFamily: '"Courier New", Courier, monospace',
        fontSize: 10,
        fill: 0x63c74d,
        align: 'center',
        padding: 2,
      },
    });
    bonusText.anchor.set(0.5, 0);
    bonusText.position.set(83, 96);
    card.addChild(bonusText);

    const buyBtn = createStaticButton({
      atlas,
      width: 138,
      height: 34,
      text: 'FORGE (30G)',
      fontSize: 12,
      fillColor: 0xfee761,
      onClick: () => dispatch({ _tag: 'buyUpgrade', track: def.track }),
    });
    buyBtn.container.position.set(14, 126);
    card.addChild(buyBtn.container);

    forgeCards.push({ track: def.track, tierText, bonusText, buyBtn });
  });

  const forgeCloseBtn = createStaticButton({
    atlas,
    width: 196,
    height: 36,
    text: 'LEAVE FORGE [E / ESC]',
    fontSize: 12,
    onClick: () => dispatch({ _tag: 'closeForge' }),
  });
  forgeCloseBtn.container.position.set(180, 266);
  forgePanelRoot.addChild(forgeCloseBtn.container);

  // ── 5. PAUSE OVERLAY ───────────────────────────────────────────────────
  const pauseOverlay = new Container();
  pauseOverlay.visible = false;
  hudLayer.addChild(pauseOverlay);

  const pauseScrim = makeScrim(0.62);
  pauseOverlay.addChild(pauseScrim);

  const pausePanelRoot = new Container();
  pauseOverlay.addChild(pausePanelRoot);

  const isDesktop = isDesktopRuntime();
  const pauseHeight = isDesktop ? 324 : 280;
  const pausePanelBg = new NineSliceSprite({
    texture: atlas.frame('ui_panel_9slice'),
    leftWidth: 7,
    topHeight: 7,
    rightWidth: 7,
    bottomHeight: 7,
    width: 310,
    height: pauseHeight,
  });
  pausePanelRoot.addChild(pausePanelBg);

  const pauseTitle = new Text({
    text: 'PAUSED',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 24,
      fontWeight: 'bold',
      fill: 0xfee761,
      stroke: { color: 0x181425, width: 4 },
      padding: 2,
    },
  });
  pauseTitle.anchor.set(0.5, 0);
  pauseTitle.position.set(155, 18);
  pausePanelRoot.addChild(pauseTitle);

  const pauseResumeBtn = createStaticButton({
    atlas,
    width: 230,
    height: 36,
    text: 'RESUME  [P / ESC]',
    onClick: () => dispatch({ _tag: 'togglePause' }),
  });
  pauseResumeBtn.container.position.set(40, 62);

  const pauseRestartBtn = createStaticButton({
    atlas,
    width: 230,
    height: 36,
    text: 'RESTART RUN  [R]',
    onClick: () => dispatch({ _tag: 'restart' }),
  });
  pauseRestartBtn.container.position.set(40, 106);

  const pauseMuteBtn = createStaticButton({
    atlas,
    width: 230,
    height: 34,
    text: 'AUDIO: ON  [M]',
    fontSize: 12,
    onClick: () => dispatch({ _tag: 'toggleMute' }),
  });
  pauseMuteBtn.container.position.set(40, 150);

  const pauseMotionBtn = createStaticButton({
    atlas,
    width: 230,
    height: 34,
    text: 'REDUCED MOTION: OFF  [V]',
    fontSize: 12,
    onClick: () => dispatch({ _tag: 'toggleReducedMotion' }),
  });
  pauseMotionBtn.container.position.set(40, 192);

  const pauseTitleBtn = createStaticButton({
    atlas,
    width: 230,
    height: 32,
    text: 'RETURN TO TITLE',
    fontSize: 12,
    onClick: () => dispatch({ _tag: 'returnToTitle' }),
  });
  pauseTitleBtn.container.position.set(40, 234);

  pausePanelRoot.addChild(
    pauseResumeBtn.container,
    pauseRestartBtn.container,
    pauseMuteBtn.container,
    pauseMotionBtn.container,
    pauseTitleBtn.container,
  );

  // Desktop-only Quit button (strictly guarded by isDesktopRuntime()!)
  if (isDesktop) {
    const quitBtn = createStaticButton({
      atlas,
      width: 230,
      height: 32,
      text: 'QUIT TO DESKTOP',
      fontSize: 12,
      fillColor: 0xe43b44,
      onClick: () => {
        const bridge = getDesktopBridge();
        if (bridge) {
          void bridge.quit();
        }
      },
    });
    quitBtn.container.position.set(40, 274);
    pausePanelRoot.addChild(quitBtn.container);
  }

  // ── 6. WON / LOST END OVERLAY ──────────────────────────────────────────
  const endOverlay = new Container();
  endOverlay.visible = false;
  hudLayer.addChild(endOverlay);

  const endScrim = makeScrim(0.68);
  endOverlay.addChild(endScrim);

  const endPanelRoot = new Container();
  endOverlay.addChild(endPanelRoot);

  const endPanelBg = new NineSliceSprite({
    texture: atlas.frame('ui_panel_9slice'),
    leftWidth: 7,
    topHeight: 7,
    rightWidth: 7,
    bottomHeight: 7,
    width: 440,
    height: 292,
  });
  endPanelRoot.addChild(endPanelBg);

  const endHeading = new Text({
    text: 'EMBERKEEP LIBERATED',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 26,
      fontWeight: 'bold',
      fill: 0xfee761,
      stroke: { color: 0x181425, width: 5 },
      padding: 2,
    },
  });
  endHeading.anchor.set(0.5, 0);
  endHeading.position.set(220, 20);
  endPanelRoot.addChild(endHeading);

  const endSubtitle = new Text({
    text: '',
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 13,
      fontWeight: 'bold',
      fill: 0xead4aa,
      stroke: { color: 0x181425, width: 3 },
      padding: 2,
    },
  });
  endSubtitle.anchor.set(0.5, 0);
  endSubtitle.position.set(220, 58);
  endPanelRoot.addChild(endSubtitle);

  const endStatsText = new BitmapText({
    text: '',
    style: {
      fontFamily: PIXEL_BITMAP_FONT,
      fontSize: 13,
      fill: 0xc0cbdc,
      align: 'center',
    },
  });
  endStatsText.anchor.set(0.5, 0);
  endStatsText.position.set(220, 96);
  endPanelRoot.addChild(endStatsText);

  const endRestartBtn = createStaticButton({
    atlas,
    width: 240,
    height: 40,
    text: 'PLAY AGAIN  [R / ENTER]',
    fontSize: 14,
    fillColor: 0xfee761,
    onClick: () => dispatch({ _tag: 'restart' }),
  });
  endRestartBtn.container.position.set(100, 186);

  const endTitleBtn = createStaticButton({
    atlas,
    width: 240,
    height: 34,
    text: 'TITLE SCREEN',
    fontSize: 12,
    onClick: () => dispatch({ _tag: 'returnToTitle' }),
  });
  endTitleBtn.container.position.set(100, 236);
  endPanelRoot.addChild(endRestartBtn.container, endTitleBtn.container);

  // ── LAYOUT / RESIZE ────────────────────────────────────────────────────
  let screenW = 1280;
  let screenH = 720;
  let lastBossPhase = 1;

  function resize(w: number, h: number): void {
    screenW = Math.max(320, w);
    screenH = Math.max(240, h);

    statsPlate.position.set(12, 12);
    topRightGroup.position.set(Math.max(268, screenW - 280), 12);

    const compactTop = screenW < 1040;
    topBanner.position.set(Math.round(screenW * 0.5), 12);
    if (compactTop) {
      zoneTitleText.style.fontSize = 15;
      zoneTitleText.position.set(0, 4);
      questLineText.style.fontSize = 11.5;
      questLineText.style.wordWrapWidth = Math.max(280, screenW - 32);
      questLineText.position.set(0, 88);
      bossBarGroup.position.set(0, 110);
    } else {
      zoneTitleText.style.fontSize = 16;
      zoneTitleText.position.set(0, 0);
      questLineText.style.fontSize = 12;
      questLineText.style.wordWrapWidth = Math.max(360, screenW - 580);
      questLineText.position.set(0, 22);
      bossBarGroup.position.set(0, 44);
    }

    bottomGroup.position.set(Math.round(screenW * 0.5), screenH - 10);
    controlsFooter.style.fontSize = screenW < 960 ? 10 : 11;
    controlsFooter.position.set(0, 0);
    controlsFooter.visible = screenW >= 740;
    interactBtn.container.position.set(-124, -52);
    toastContainer.position.set(0, -76);

    const redrawScrim = (scrim: Graphics) => {
      scrim.clear().rect(0, 0, screenW, screenH).fill(0x181425);
      scrim.hitArea = new Rectangle(0, 0, screenW, screenH);
    };
    redrawScrim(titleScrim);
    redrawScrim(forgeScrim);
    redrawScrim(pauseScrim);
    redrawScrim(endScrim);

    titleCard.position.set(Math.round((screenW - 500) * 0.5), Math.round((screenH - 256) * 0.5));
    forgePanelRoot.position.set(
      Math.round((screenW - 556) * 0.5),
      Math.round((screenH - 318) * 0.5),
    );
    pausePanelRoot.position.set(
      Math.round((screenW - 310) * 0.5),
      Math.round((screenH - pauseHeight) * 0.5),
    );
    endPanelRoot.position.set(
      Math.round((screenW - 440) * 0.5),
      Math.round((screenH - 292) * 0.5),
    );
  }

  return {
    resize,
    update(state, settings): void {
      const tag = state.flow.tag;
      const showHud = tag !== 'Title';
      inGameGroup.visible = showHud;
      titleOverlay.visible = tag === 'Title';
      forgeOverlay.visible = tag === 'Forge';
      pauseOverlay.visible = tag === 'Paused';
      endOverlay.visible = tag === 'Won' || tag === 'Lost';

      // Settings buttons
      soundBtn.setLabel(settings.muted ? 'SFX: OFF' : 'SFX: ON');
      motionBtn.setLabel(settings.reducedMotion ? 'FX: LOW' : 'FX: FULL');
      pauseMuteBtn.setLabel(settings.muted ? 'AUDIO: OFF  [M]' : 'AUDIO: ON  [M]');
      pauseMotionBtn.setLabel(
        settings.reducedMotion ? 'REDUCED MOTION: ON  [V]' : 'REDUCED MOTION: OFF  [V]',
      );

      if (!showHud) {
        return;
      }

      // Character Plate counters
      const p = state.player;
      const hpRatio = Math.max(0, Math.min(1, p.hp / Math.max(1, p.maxHp)));
      hpBarFill.scale.x = hpRatio;
      hpCounter.text = `${p.hp}/${p.maxHp}`;

      lvCounter.text = `LV ${p.level}`;
      if (p.nextLevelXp !== null) {
        const prevThreshold = p.level <= 1 ? 0 : [0, 60, 140, 250, 400, 600][p.level - 1] ?? 0;
        const span = Math.max(1, p.nextLevelXp - prevThreshold);
        const xpRatio = Math.max(0, Math.min(1, (p.xp - prevThreshold) / span));
        xpBarFill.scale.x = xpRatio;
        xpCounter.text = `${p.xp}/${p.nextLevelXp}`;
      } else {
        xpBarFill.scale.x = 1;
        xpCounter.text = 'MAX';
      }

      goldCounter.text = `${p.gold}`;
      potionCounter.text = `${p.potions}/${p.maxPotions} [F]`;
      potionBtn.alpha = p.potions > 0 ? 1 : 0.55;

      keyIcon.alpha = p.hasCryptKey ? 1 : 0.28;
      keyIcon.tint = p.hasCryptKey ? 0xffffff : 0x5a6988;
      keyText.tint = p.hasCryptKey ? 0xfee761 : 0x5a6988;

      // Zone & Quest labels (Pixi ignores identical string writes)
      zoneTitleText.text = ZONE_TITLES[state.zoneId];
      questLineText.text = QUEST_OBJECTIVES[state.questStage];

      // Boss Bar
      if (state.boss && state.boss.active) {
        bossBarGroup.visible = true;
        const bRatio = Math.max(0, Math.min(1, state.boss.hp / Math.max(1, state.boss.maxHp)));
        bossBarFill.scale.x = bRatio;
        bossHpCounter.text = `${state.boss.hp}/${state.boss.maxHp}`;
        if (state.boss.phase !== lastBossPhase) {
          lastBossPhase = state.boss.phase;
          const borderCol = state.boss.phase >= 2 ? 0xb55088 : 0xfeae34;
          bossBarBorder
            .clear()
            .rect(-152, 18, 304, 14)
            .fill(0x181425)
            .stroke({ color: borderCol, width: 2 });
          bossNameText.style.fill = state.boss.phase >= 2 ? 0xb55088 : 0xfeae34;
        }
      } else {
        bossBarGroup.visible = false;
      }

      // Context Interact Prompt
      if (tag === 'Playing' && p.nearbyInteract !== null) {
        interactBtn.container.visible = true;
        const baseLabel = INTERACT_LABELS[p.nearbyInteract.kind];
        interactBtn.setLabel(
          p.nearbyInteract.locked ? '[E] Crypt Gate (Key Required)' : baseLabel,
        );
      } else {
        interactBtn.container.visible = false;
      }

      // Static Toast Banner
      if (state.toast !== null) {
        const msg = formatToast(state.toast.code, state.toast.amount);
        if (toastText.text !== msg) {
          toastText.text = msg;
          const padW = Math.max(220, toastText.width + 26);
          toastBg
            .clear()
            .roundRect(-padW * 0.5, -14, padW, 28, 4)
            .fill({ color: 0x181425, alpha: 0.88 })
            .stroke({ color: 0xfeae34, width: 1.5 });
        }
        toastContainer.visible = true;
      } else {
        toastContainer.visible = false;
      }

      // Forge Upgrade Cards
      if (tag === 'Forge') {
        const f = state.forge;
        forgeGoldText.text = `GOLD: ${f.gold}`;

        const bladeCard = forgeCards[0]!;
        bladeCard.tierText.text =
          f.bladeCost !== null
            ? `${BLADE_TIER_NAMES[f.bladeTier]} ->\n${BLADE_TIER_NAMES[f.bladeTier + 1]}`
            : `${BLADE_TIER_NAMES[f.bladeTier]}\n(MAX TIER)`;
        bladeCard.buyBtn.setLabel(f.bladeCost !== null ? `FORGE (${f.bladeCost}G)` : 'MAXED');
        bladeCard.buyBtn.setEnabled(f.bladeCost !== null && f.gold >= f.bladeCost);

        const armorCard = forgeCards[1]!;
        armorCard.tierText.text =
          f.armorCost !== null
            ? `${ARMOR_TIER_NAMES[f.armorTier]} ->\n${ARMOR_TIER_NAMES[f.armorTier + 1]}`
            : `${ARMOR_TIER_NAMES[f.armorTier]}\n(MAX TIER)`;
        armorCard.buyBtn.setLabel(f.armorCost !== null ? `FORGE (${f.armorCost}G)` : 'MAXED');
        armorCard.buyBtn.setEnabled(f.armorCost !== null && f.gold >= f.armorCost);

        const satchelCard = forgeCards[2]!;
        satchelCard.tierText.text =
          f.satchelCost !== null
            ? `${SATCHEL_TIER_NAMES[f.satchelTier]} ->\n${SATCHEL_TIER_NAMES[f.satchelTier + 1]}`
            : `${SATCHEL_TIER_NAMES[f.satchelTier]}\n(MAX TIER)`;
        satchelCard.buyBtn.setLabel(f.satchelCost !== null ? `FORGE (${f.satchelCost}G)` : 'MAXED');
        satchelCard.buyBtn.setEnabled(f.satchelCost !== null && f.gold >= f.satchelCost);
      }

      // End Screen (Won / Lost)
      if (tag === 'Won' || tag === 'Lost') {
        const sum = state.runSummary;
        if (tag === 'Won') {
          endHeading.text = 'EMBERKEEP LIBERATED';
          endHeading.style.fill = 0xfee761;
          endSubtitle.text = 'The Dark Warden has fallen and Hearthglen is safe.';
          endRestartBtn.setLabel('PLAY AGAIN  [R / ENTER]');
        } else {
          endHeading.text = 'FALLEN IN BATTLE';
          endHeading.style.fill = 0xe43b44;
          const causeName = state.flow.defeatCause
            ? DEFEAT_CAUSE_LABELS[state.flow.defeatCause]
            : 'darkness';
          endSubtitle.text = `Defeated by ${causeName}`;
          endRestartBtn.setLabel('RISE AGAIN  [R / ENTER]');
        }
        endStatsText.text = [
          `TIME: ${formatElapsedTime(sum.elapsedSec)}    LEVEL: ${sum.level}`,
          `FOES SLAIN: ${sum.enemiesSlain}    PARRIES: ${sum.parriesLanded}`,
          `GOLD COLLECTED: ${sum.goldCollected}`,
        ].join('\n');
      }
    },
    dispose(): void {
      hudLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    },
  };
}
