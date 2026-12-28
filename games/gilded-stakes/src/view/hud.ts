import { isDesktopRuntime } from 'brought/core';
import { PIXI } from 'brought/render';
import type { SeatState, TuningData, ViewStateSnapshot } from '../sim/index.ts';
import { FONT_DISPLAY, FONT_MONO, PALETTE, type ProceduralTextures } from './palette.ts';

export interface HudCallbacks {
  readonly onStartGame: () => void;
  readonly onTogglePause: () => void;
  readonly onRestartGame: () => void;
  readonly onToggleMute: () => void;
  readonly onToggleReducedMotion: () => void;
  readonly onQuitDesktop: () => void;
}

export interface HudView {
  readonly root: PIXI.Container;
  getTopBarHeight(): number;
  flashSeat(side: 'player' | 'ai', color: number, alpha: number): void;
  update(state: ViewStateSnapshot, muted: boolean, reducedMotion: boolean): void;
  layout(width: number, height: number): void;
  dispose(): void;
}

interface SeatPanelHandle {
  readonly root: PIXI.Container;
  readonly bg: PIXI.Graphics;
  readonly flashOverlay: PIXI.Graphics;
  readonly nameText: PIXI.Text;
  readonly goldText: PIXI.BitmapText;
  readonly barGraphics: PIXI.Graphics;
  readonly shieldText: PIXI.BitmapText;
  readonly coinSprites: readonly PIXI.Sprite[];
  readonly accent: number;
  width: number;
  height: number;
}

interface PillButtonHandle {
  readonly root: PIXI.Container;
  readonly bg: PIXI.Graphics;
  readonly label: PIXI.Text;
  width: number;
  height: number;
  hovered: boolean;
  active: boolean;
  danger: boolean;
}

function createPillButton(
  initialText: string,
  onTap: () => void,
  danger = false,
): PillButtonHandle {
  const root = new PIXI.Container();
  root.eventMode = 'static';
  root.cursor = 'pointer';
  const bg = new PIXI.Graphics();
  const label = new PIXI.Text({
    text: initialText,
    style: {
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: 11,
      fontWeight: 'bold',
      fill: PALETTE.ivory,
    },
  });
  label.anchor.set(0.5);
  root.addChild(bg, label);

  const handle: PillButtonHandle = {
    root,
    bg,
    label,
    width: 56,
    height: 24,
    hovered: false,
    active: false,
    danger,
  };

  const redraw = () => {
    bg.clear();
    const fill = handle.danger
      ? handle.hovered
        ? 0x8b2828
        : 0x5c1d1d
      : handle.active
        ? 0x2a523e
        : handle.hovered
          ? 0x1d3b2f
          : PALETTE.panelBg;
    const stroke = handle.danger
      ? PALETTE.raidCrimson
      : handle.active || handle.hovered
        ? PALETTE.brassBright
        : PALETTE.brassDark;
    bg.roundRect(-handle.width * 0.5, -handle.height * 0.5, handle.width, handle.height, 6)
      .fill(fill)
      .stroke({ width: 1.4, color: stroke });
  };

  root.on('pointerover', () => {
    handle.hovered = true;
    redraw();
  });
  root.on('pointerout', () => {
    handle.hovered = false;
    redraw();
  });
  root.on('pointertap', onTap);

  return handle;
}

function redrawPillButton(btn: PillButtonHandle, text: string, width: number, active: boolean): void {
  btn.width = width;
  btn.active = active;
  btn.label.text = text;
  btn.root.hitArea = new PIXI.Rectangle(-width * 0.5, -btn.height * 0.5, width, btn.height);
  btn.bg.clear();
  const fill = btn.danger
    ? btn.hovered
      ? 0x8b2828
      : 0x5c1d1d
    : active
      ? 0x2a523e
      : btn.hovered
        ? 0x1d3b2f
        : PALETTE.panelBg;
  const stroke = btn.danger
    ? PALETTE.raidCrimson
    : active || btn.hovered
      ? PALETTE.brassBright
      : PALETTE.brassDark;
  btn.bg
    .roundRect(-width * 0.5, -btn.height * 0.5, width, btn.height, 6)
    .fill(fill)
    .stroke({ width: 1.4, color: stroke });
}

function createModalButton(
  text: string,
  width: number,
  height: number,
  fillColor: number,
  strokeColor: number,
  textColor: number,
  onTap: () => void,
): PIXI.Container {
  const root = new PIXI.Container();
  root.eventMode = 'static';
  root.cursor = 'pointer';
  root.hitArea = new PIXI.Rectangle(-width * 0.5, -height * 0.5, width, height);

  const bg = new PIXI.Graphics();
  const label = new PIXI.Text({
    text,
    style: {
      fontFamily: 'Georgia, serif',
      fontSize: 16,
      fontWeight: 'bold',
      fill: textColor,
    },
  });
  label.anchor.set(0.5);
  root.addChild(bg, label);

  const draw = (hovered: boolean) => {
    bg.clear();
    bg.roundRect(-width * 0.5, -height * 0.5, width, height, 10)
      .fill(hovered ? strokeColor : fillColor)
      .stroke({ width: 2.2, color: strokeColor });
  };
  draw(false);

  root.on('pointerover', () => draw(true));
  root.on('pointerout', () => draw(false));
  root.on('pointertap', onTap);
  return root;
}

export function createHudView(
  tuning: TuningData,
  textures: ProceduralTextures,
  callbacks: HudCallbacks,
): HudView {
  const root = new PIXI.Container();
  root.label = 'hud-root';

  const isDesktop = isDesktopRuntime();

  const createSeatPanel = (name: string, accent: number): SeatPanelHandle => {
    const panel = new PIXI.Container();
    const bg = new PIXI.Graphics();
    const flashOverlay = new PIXI.Graphics();
    flashOverlay.alpha = 0;
    flashOverlay.eventMode = 'none';

    const nameText = new PIXI.Text({
      text: name,
      style: {
        fontFamily: 'Georgia, serif',
        fontSize: 13,
        fontWeight: 'bold',
        fill: accent,
        letterSpacing: 0.8,
      },
    });
    nameText.anchor.set(0, 0.5);

    const goldText = new PIXI.BitmapText({
      text: `00/${tuning.winGold}`,
      style: {
        fontFamily: FONT_MONO,
        fontSize: 16,
        fill: PALETTE.ivory,
      },
    });
    goldText.anchor.set(1, 0.5);

    const barGraphics = new PIXI.Graphics();

    const shieldText = new PIXI.BitmapText({
      text: `SHIELD 0/${tuning.maxShield}`,
      style: {
        fontFamily: FONT_MONO,
        fontSize: 12,
        fill: PALETTE.wardTeal,
      },
    });
    shieldText.anchor.set(0, 0.5);

    const coinSprites: PIXI.Sprite[] = [];
    const coinCount = Math.max(2, tuning.startingLuckyCoins);
    for (let i = 0; i < coinCount; i++) {
      const s = new PIXI.Sprite(textures.coinActive);
      s.anchor.set(0.5);
      s.scale.set(0.68);
      coinSprites.push(s);
    }

    panel.addChild(bg, nameText, goldText, barGraphics, shieldText, ...coinSprites, flashOverlay);
    root.addChild(panel);

    return {
      root: panel,
      bg,
      flashOverlay,
      nameText,
      goldText,
      barGraphics,
      shieldText,
      coinSprites,
      accent,
      width: 280,
      height: 78,
    };
  };

  const playerPanel = createSeatPanel('YOU', PALETTE.goldText);
  const aiPanel = createSeatPanel('THE BROKER', PALETTE.aiCrimsonBright);

  // Top-Center Utility Header
  const centerGroup = new PIXI.Container();
  root.addChild(centerGroup);

  const turnText = new PIXI.BitmapText({
    text: 'TURN 01',
    style: {
      fontFamily: FONT_MONO,
      fontSize: 16,
      fill: PALETTE.ivory,
    },
  });
  turnText.anchor.set(0.5, 0);

  const turnSubLabel = new PIXI.Text({
    text: 'YOUR TURN',
    style: {
      fontFamily: 'Georgia, serif',
      fontSize: 11,
      fontWeight: 'bold',
      fill: PALETTE.goldText,
      letterSpacing: 1,
    },
  });
  turnSubLabel.anchor.set(0.5, 0);

  const pauseBtn = createPillButton('PAUSE', callbacks.onTogglePause);
  const muteBtn = createPillButton('SFX', callbacks.onToggleMute);
  const motionBtn = createPillButton('FX', callbacks.onToggleReducedMotion);
  const restartBtn = createPillButton('RESET', callbacks.onRestartGame);
  const quitBtn = isDesktop ? createPillButton('QUIT', callbacks.onQuitDesktop, true) : null;

  centerGroup.addChild(turnText, turnSubLabel, pauseBtn.root, muteBtn.root, motionBtn.root, restartBtn.root);
  if (quitBtn) {
    centerGroup.addChild(quitBtn.root);
  }

  // Modal Overlay Layer (Title / Paused / Game Over)
  const modalLayer = new PIXI.Container();
  modalLayer.label = 'hud-modals';
  root.addChild(modalLayer);

  const scrim = new PIXI.Graphics();
  scrim.eventMode = 'static';
  modalLayer.addChild(scrim);

  // Title Modal Card
  const titleCard = new PIXI.Container();
  const titleBg = new PIXI.Graphics();
  titleBg
    .roundRect(-270, -184, 540, 368, 18)
    .fill(PALETTE.panelBg)
    .stroke({ width: 3, color: PALETTE.brass });
  titleBg
    .roundRect(-258, -172, 516, 344, 12)
    .stroke({ width: 1, color: PALETTE.brassDark, alpha: 0.7 });

  // Procedural emblem: twin ivory dice flank a gold coin
  const titleDieL = new PIXI.Sprite(textures.dieActive[6]);
  titleDieL.anchor.set(0.5);
  titleDieL.scale.set(0.64);
  titleDieL.position.set(-54, -126);
  titleDieL.rotation = -0.12;

  const titleDieR = new PIXI.Sprite(textures.dieActive[5]);
  titleDieR.anchor.set(0.5);
  titleDieR.scale.set(0.64);
  titleDieR.position.set(54, -126);
  titleDieR.rotation = 0.12;

  const titleCoin = new PIXI.Sprite(textures.coinActive);
  titleCoin.anchor.set(0.5);
  titleCoin.scale.set(1.2);
  titleCoin.position.set(0, -126);

  const titleHeading = new PIXI.BitmapText({
    text: 'GILDED STAKES',
    style: {
      fontFamily: FONT_DISPLAY,
      fontSize: 34,
      fill: PALETTE.brassBright,
    },
  });
  titleHeading.anchor.set(0.5);
  titleHeading.position.set(0, -72);

  const titleSubtitle = new PIXI.Text({
    text: 'Emerald Felt Push-Your-Luck Dice Duel vs. The Broker',
    style: {
      fontFamily: 'Georgia, serif',
      fontSize: 13.5,
      fill: PALETTE.ivoryMid,
    },
  });
  titleSubtitle.anchor.set(0.5);
  titleSubtitle.position.set(0, -40);

  const rulesBox = new PIXI.Graphics();
  rulesBox
    .roundRect(-234, -16, 468, 108, 10)
    .fill(PALETTE.feltRecess)
    .stroke({ width: 1.2, color: PALETTE.brassDark });

  const rulesText = new PIXI.Text({
    text:
      '• Roll 2d6 and claim 1 UNCLAIMED face (1-6) each roll. Doubles add +2 Surge.\n' +
      '• Slot into VAULT (Gold +2 chain), WARD (Shield cap 12), or RAID (Drain).\n' +
      '• First to 45 Gold wins. Vault milestones lock permanently at 15 & 30 Gold.\n' +
      '• Push against rising bust odds, or spend your 2 Lucky Coins to reroll/rescue.',
    style: {
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: 12.2,
      lineHeight: 21,
      fill: PALETTE.ivory,
    },
  });
  rulesText.anchor.set(0, 0.5);
  rulesText.position.set(-220, 38);

  const playBtn = createModalButton(
    'PLAY MATCH  [Space]',
    244,
    46,
    PALETTE.goldFill,
    PALETTE.brassBright,
    PALETTE.inkDark,
    callbacks.onStartGame,
  );
  playBtn.position.set(0, 126);

  const controlsHint = new PIXI.Text({
    text: 'Click or Keys: Space Roll/Push · 1/2 Die · A/S/D Lanes · B Bank · C Coin · P Pause · M SFX',
    style: {
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: 10.5,
      fill: PALETTE.textMuted,
    },
  });
  controlsHint.anchor.set(0.5);
  controlsHint.position.set(0, 162);

  titleCard.addChild(
    titleBg,
    titleDieL,
    titleDieR,
    titleCoin,
    titleHeading,
    titleSubtitle,
    rulesBox,
    rulesText,
    playBtn,
    controlsHint,
  );
  modalLayer.addChild(titleCard);

  // Paused Modal Card
  const pauseCard = new PIXI.Container();
  const pauseBg = new PIXI.Graphics();
  const pauseHeight = isDesktop ? 276 : 230;
  pauseBg
    .roundRect(-190, -pauseHeight * 0.5, 380, pauseHeight, 16)
    .fill(PALETTE.panelBg)
    .stroke({ width: 2.5, color: PALETTE.brass });

  const pauseHeading = new PIXI.BitmapText({
    text: 'PAUSED',
    style: {
      fontFamily: FONT_DISPLAY,
      fontSize: 28,
      fill: PALETTE.brassBright,
    },
  });
  pauseHeading.anchor.set(0.5);
  pauseHeading.position.set(0, -pauseHeight * 0.5 + 38);

  const pauseStats = new PIXI.Text({
    text: 'You 0 Gold · The Broker 0 Gold · Turn 1',
    style: {
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: 13,
      fill: PALETTE.ivoryMid,
    },
  });
  pauseStats.anchor.set(0.5);
  pauseStats.position.set(0, -pauseHeight * 0.5 + 72);

  const resumeModalBtn = createModalButton(
    'RESUME  [P / Esc]',
    220,
    42,
    PALETTE.goldFill,
    PALETTE.brassBright,
    PALETTE.inkDark,
    callbacks.onTogglePause,
  );
  resumeModalBtn.position.set(0, -pauseHeight * 0.5 + 124);

  const restartModalBtn = createModalButton(
    'RESTART MATCH  [R]',
    220,
    42,
    0x1b3a2c,
    PALETTE.brass,
    PALETTE.ivory,
    callbacks.onRestartGame,
  );
  restartModalBtn.position.set(0, -pauseHeight * 0.5 + 178);

  pauseCard.addChild(pauseBg, pauseHeading, pauseStats, resumeModalBtn, restartModalBtn);
  if (isDesktop) {
    const quitModalBtn = createModalButton(
      'QUIT TO DESKTOP',
      220,
      38,
      0x5a1c1c,
      PALETTE.raidCrimson,
      PALETTE.ivory,
      callbacks.onQuitDesktop,
    );
    quitModalBtn.position.set(0, -pauseHeight * 0.5 + 230);
    pauseCard.addChild(quitModalBtn);
  }
  modalLayer.addChild(pauseCard);

  // Game Over Modal Card
  const gameOverCard = new PIXI.Container();
  const gameOverBg = new PIXI.Graphics();
  gameOverBg
    .roundRect(-230, -156, 460, 312, 18)
    .fill(PALETTE.panelBg)
    .stroke({ width: 3, color: PALETTE.brass });

  const gameOverHeading = new PIXI.BitmapText({
    text: 'VICTORY!',
    style: {
      fontFamily: FONT_DISPLAY,
      fontSize: 32,
      fill: PALETTE.brassBright,
    },
  });
  gameOverHeading.anchor.set(0.5);
  gameOverHeading.position.set(0, -108);

  const gameOverScore = new PIXI.Text({
    text: 'You 45 Gold  ·  The Broker 30 Gold',
    style: {
      fontFamily: 'Georgia, serif',
      fontSize: 16,
      fontWeight: 'bold',
      fill: PALETTE.ivory,
    },
  });
  gameOverScore.anchor.set(0.5);
  gameOverScore.position.set(0, -64);

  const gameOverMeta = new PIXI.Text({
    text: '',
    style: {
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: 12.5,
      lineHeight: 22,
      fill: PALETTE.textMuted,
      align: 'center',
    },
  });
  gameOverMeta.anchor.set(0.5);
  gameOverMeta.position.set(0, 4);

  const playAgainBtn = createModalButton(
    'PLAY AGAIN  [Space / R]',
    248,
    46,
    PALETTE.goldFill,
    PALETTE.brassBright,
    PALETTE.inkDark,
    callbacks.onRestartGame,
  );
  playAgainBtn.position.set(0, 96);

  gameOverCard.addChild(gameOverBg, gameOverHeading, gameOverScore, gameOverMeta, playAgainBtn);
  modalLayer.addChild(gameOverCard);

  let topBarHeight = 90;
  let lastViewportW = 1280;

  const drawSeatPanel = (
    panel: SeatPanelHandle,
    seat: SeatState,
    isActive: boolean,
    isPlayer: boolean,
  ) => {
    const w = panel.width;
    const h = panel.height;
    const padX = 12;

    panel.bg.clear();
    panel.bg
      .roundRect(0, 0, w, h, 10)
      .fill(PALETTE.panelBg)
      .stroke({
        width: isActive ? 2.4 : 1.4,
        color: isActive ? (isPlayer ? PALETTE.brassBright : PALETTE.aiCrimsonBright) : PALETTE.brassDark,
      });

    panel.nameText.position.set(padX, 15);
    panel.goldText.text = `${seat.bankedGold}/${tuning.winGold}G`;
    panel.goldText.position.set(w - padX, 15);
    panel.goldText.tint = seat.bankedGold >= tuning.winGold ? PALETTE.brassBright : PALETTE.ivory;

    // Progress bar with milestone locks (15 / 30)
    const barX = padX;
    const barY = 30;
    const barW = w - padX * 2;
    const barH = 14;
    const goldRatio = Math.max(0, Math.min(1, seat.bankedGold / tuning.winGold));
    const lockedRatio = Math.max(0, Math.min(1, seat.lockedTier / tuning.winGold));

    panel.barGraphics.clear();
    panel.barGraphics
      .roundRect(barX, barY, barW, barH, 5)
      .fill(PALETTE.feltRecess)
      .stroke({ width: 1, color: PALETTE.brassDark });

    if (goldRatio > 0) {
      panel.barGraphics
        .roundRect(barX + 1, barY + 1, Math.max(4, (barW - 2) * goldRatio), barH - 2, 4)
        .fill(isPlayer ? PALETTE.goldFill : PALETTE.aiCrimson);
    }
    if (lockedRatio > 0) {
      panel.barGraphics
        .roundRect(barX + 1, barY + 1, Math.max(4, (barW - 2) * lockedRatio), barH - 2, 4)
        .fill(isPlayer ? PALETTE.goldLocked : 0x992e2b);
    }

    // Milestone ticks (15 and 30)
    for (let i = 0; i < tuning.milestones.length; i++) {
      const tier = tuning.milestones[i]!;
      const tx = barX + (tier / tuning.winGold) * barW;
      const reached = seat.lockedTier >= tier;
      panel.barGraphics
        .moveTo(tx, barY - 2)
        .lineTo(tx, barY + barH + 2)
        .stroke({ width: reached ? 2.4 : 1.5, color: reached ? PALETTE.brassBright : PALETTE.ivoryMid });
    }

    // Bottom row: Shield + Lucky Coin pips
    const botY = h - 15;
    panel.shieldText.text = `SHIELD ${seat.shield}/${tuning.maxShield}`;
    panel.shieldText.position.set(padX, botY);
    panel.shieldText.tint = seat.shield > 0 ? PALETTE.wardTeal : PALETTE.textMuted;

    for (let i = 0; i < panel.coinSprites.length; i++) {
      const sprite = panel.coinSprites[i]!;
      sprite.texture = i < seat.luckyCoins ? textures.coinActive : textures.coinSpent;
      sprite.position.set(w - padX - 10 - (panel.coinSprites.length - 1 - i) * 22, botY);
    }
  };

  return {
    root,
    getTopBarHeight(): number {
      return topBarHeight;
    },
    flashSeat(side: 'player' | 'ai', color: number, alpha: number): void {
      const panel = side === 'player' ? playerPanel : aiPanel;
      panel.flashOverlay.clear();
      if (alpha > 0.01) {
        panel.flashOverlay
          .roundRect(0, 0, panel.width, panel.height, 10)
          .fill({ color, alpha: Math.min(0.45, alpha) });
      }
      panel.flashOverlay.alpha = Math.max(0, Math.min(1, alpha));
    },
    layout(width: number, height: number): void {
      lastViewportW = width;

      const pad = 12;
      const centerMinW = isDesktop && width >= 980 ? 310 : width >= 1060 ? 290 : 236;
      const panelW = Math.max(200, Math.min(340, Math.floor((width - centerMinW - pad * 4) * 0.5)));
      const panelH = Math.max(74, Math.min(84, Math.round(height * 0.125)));
      topBarHeight = panelH + pad * 2 - 4;

      playerPanel.width = panelW;
      playerPanel.height = panelH;
      playerPanel.root.position.set(pad, pad);

      aiPanel.width = panelW;
      aiPanel.height = panelH;
      aiPanel.root.position.set(width - pad - panelW, pad);

      centerGroup.position.set(width * 0.5, pad);
      turnText.position.set(0, 2);
      turnSubLabel.position.set(0, 24);

      const wide = width >= 1060;
      const buttons = quitBtn
        ? [pauseBtn, muteBtn, motionBtn, restartBtn, quitBtn]
        : [pauseBtn, muteBtn, motionBtn, restartBtn];
      const gap = 5;
      const btnW = wide ? 68 : 54;
      const totalW = buttons.length * btnW + (buttons.length - 1) * gap;
      const startX = -totalW * 0.5 + btnW * 0.5;
      const btnY = panelH - 14;
      for (let i = 0; i < buttons.length; i++) {
        const b = buttons[i]!;
        b.width = btnW;
        b.root.position.set(startX + i * (btnW + gap), btnY);
      }

      // Scrim & modals
      scrim.clear();
      scrim.rect(0, 0, width, height).fill({ color: PALETTE.modalScrim, alpha: 0.78 });
      scrim.hitArea = new PIXI.Rectangle(0, 0, width, height);

      const modalScale = Math.min(1, (width - 36) / 540, (height - 36) / 380);
      titleCard.position.set(width * 0.5, height * 0.5);
      titleCard.scale.set(modalScale);
      pauseCard.position.set(width * 0.5, height * 0.5);
      pauseCard.scale.set(modalScale);
      gameOverCard.position.set(width * 0.5, height * 0.5);
      gameOverCard.scale.set(modalScale);
    },
    update(state: ViewStateSnapshot, muted: boolean, reducedMotion: boolean): void {
      const { flow, match, turn } = state;
      const isPlaying = flow._tag === 'Playing';

      drawSeatPanel(playerPanel, match.player, isPlaying && turn.activeSide === 'player', true);
      drawSeatPanel(aiPanel, match.ai, isPlaying && turn.activeSide === 'ai', false);

      const turnNumStr = turn.turnNumber < 10 ? `0${turn.turnNumber}` : `${turn.turnNumber}`;
      turnText.text = `TURN ${turnNumStr}`;
      if (flow._tag === 'Playing') {
        turnSubLabel.text = turn.activeSide === 'player' ? 'YOUR TURN' : 'BROKER TURN';
        turnSubLabel.style.fill =
          turn.activeSide === 'player' ? PALETTE.goldText : PALETTE.aiCrimsonBright;
      } else {
        turnSubLabel.text = flow._tag.toUpperCase();
        turnSubLabel.style.fill = PALETTE.textMuted;
      }

      const wide = lastViewportW >= 1060;
      const btnW = wide ? 68 : 54;
      redrawPillButton(
        pauseBtn,
        flow._tag === 'Paused' ? (wide ? 'PLAY [P]' : 'PLAY') : wide ? 'PAUSE [P]' : 'PAUSE',
        btnW,
        flow._tag === 'Paused',
      );
      redrawPillButton(
        muteBtn,
        muted ? (wide ? 'MUTE [M]' : 'MUTE') : wide ? 'SFX [M]' : 'SFX',
        btnW,
        muted,
      );
      redrawPillButton(
        motionBtn,
        reducedMotion ? (wide ? 'CALM [V]' : 'CALM') : wide ? 'FX [V]' : 'FX',
        btnW,
        reducedMotion,
      );
      redrawPillButton(restartBtn, wide ? 'RESET [R]' : 'RESET', btnW, false);
      if (quitBtn) {
        redrawPillButton(quitBtn, 'QUIT', btnW, false);
      }

      // Modals
      const showModal = flow._tag !== 'Playing';
      modalLayer.visible = showModal;
      titleCard.visible = flow._tag === 'Title';
      pauseCard.visible = flow._tag === 'Paused';
      gameOverCard.visible = flow._tag === 'GameOver';

      if (flow._tag === 'Paused') {
        pauseStats.text = `You ${match.player.bankedGold}G (Tier ${match.player.lockedTier}) · Broker ${match.ai.bankedGold}G (Tier ${match.ai.lockedTier}) · Turn ${turn.turnNumber}`;
      } else if (flow._tag === 'GameOver') {
        const playerWon = flow.winner === 'player';
        gameOverHeading.text = playerWon ? 'VICTORY!' : 'THE BROKER WINS';
        gameOverHeading.tint = playerWon ? PALETTE.brassBright : PALETTE.aiCrimsonBright;
        gameOverScore.text = `You ${flow.playerGold} Gold  ·  The Broker ${flow.aiGold} Gold  (${flow.turns} Turns)`;
        gameOverMeta.text =
          `Your Raids Dealt: ${match.player.raidsDealt}   ·   Broker Raids Dealt: ${match.ai.raidsDealt}\n` +
          `Your Busts: ${match.player.bustCount}   ·   Broker Busts: ${match.ai.bustCount}\n` +
          `Crown Sweeps — You: ${match.player.crownSweeps}   ·   Broker: ${match.ai.crownSweeps}`;
      }
    },
    dispose(): void {
      root.destroy({ children: true });
    },
  };
}
