import { PIXI } from 'brought/render';
import type {
  BoardTuning,
  LaneId,
  LastSummary,
  ViewStateSnapshot,
} from '../sim/index.ts';
import { FONT_MONO, PALETTE, type ProceduralTextures } from './palette.ts';

export interface TabletopCallbacks {
  readonly onPrimaryAction: () => void;
  readonly onSecondaryAction: () => void;
  readonly onAssignLane: (lane: LaneId) => void;
  readonly onSpendCoin: () => void;
}

interface LaneCardHandle {
  readonly lane: LaneId;
  readonly root: PIXI.Container;
  readonly bg: PIXI.Graphics;
  readonly subtotalText: PIXI.BitmapText;
  readonly previewText: PIXI.Text;
  readonly accent: number;
  readonly darkFill: number;
  hovered: boolean;
  interactive: boolean;
}

interface ActionButtonHandle {
  readonly root: PIXI.Container;
  readonly bg: PIXI.Graphics;
  readonly label: PIXI.Text;
  readonly width: number;
  readonly height: number;
  enabled: boolean;
  hovered: boolean;
  fillColor: number;
  strokeColor: number;
  textColor: number;
}

export interface TabletopView {
  readonly root: PIXI.Container;
  readonly diceLayer: PIXI.Container;
  readonly laneTokenLayer: PIXI.Container;
  readonly fxLayer: PIXI.Container;
  setBoardOffset(dx: number, dy: number): void;
  flashLane(lane: LaneId, alpha: number): void;
  update(state: ViewStateSnapshot): void;
  layout(viewportWidth: number, viewportHeight: number, topInset: number): void;
  dispose(): void;
}

function formatSummaryLine(summary: LastSummary | null): string {
  if (summary === null) {
    return 'First to 45 Gold wins. Vault milestones lock permanently at 15 and 30.';
  }
  const actor = summary.side === 'player' ? 'You' : 'The Broker';
  switch (summary._tag) {
    case 'Rolled':
      return summary.isDoubles
        ? `${actor} rolled Doubles ${summary.d0}-${summary.d1} (+2 Surge bonus).`
        : `${actor} rolled ${summary.d0} and ${summary.d1}.`;
    case 'Slotted': {
      const laneName =
        summary.lane === 'vault' ? 'Vault' : summary.lane === 'ward' ? 'Ward' : 'Raid';
      const bonusParts: string[] = [];
      if (summary.chainBonus > 0) bonusParts.push(`+${summary.chainBonus} chain`);
      if (summary.doublesBonus > 0) bonusParts.push(`+${summary.doublesBonus} surge`);
      const suffix = bonusParts.length > 0 ? ` (${bonusParts.join(', ')})` : '';
      return `${actor} slotted ${summary.pip} into ${laneName} for +${summary.gain}${suffix}.`;
    }
    case 'Banked': {
      const parts: string[] = [];
      if (summary.goldAdded > 0) parts.push(`+${summary.goldAdded} Gold`);
      if (summary.shieldAdded > 0) parts.push(`+${summary.shieldAdded} Shield`);
      if (summary.shieldBroken > 0 || summary.goldDrained > 0) {
        parts.push(`Raid -${summary.shieldBroken}S / -${summary.goldDrained}G`);
      }
      if (summary.milestoneLocked !== null) {
        parts.push(`Tier ${summary.milestoneLocked} Locked`);
      }
      if (summary.crownSweep) {
        parts.push('Crown Sweep +10');
      }
      return `${actor} banked: ${parts.join(' · ') || 'Turn passed'}.`;
    }
    case 'Busted':
      return `${actor} busted! Lost ${summary.lostVault}G / ${summary.lostWard}S / ${summary.lostRaid}R pending.`;
    case 'CoinReroll':
      return summary.wasRescue
        ? `${actor} spent a Lucky Coin to rescue the bust!`
        : `${actor} spent a Lucky Coin to reroll both dice.`;
  }
}

function riskBadgeColor(bustPercent: number): number {
  if (bustPercent <= 11) return PALETTE.riskLow;
  if (bustPercent <= 25) return PALETTE.riskMid;
  if (bustPercent <= 44) return PALETTE.riskHigh;
  return PALETTE.riskCrit;
}

function drawLaneIcon(lane: LaneId, color: number): PIXI.Graphics {
  const g = new PIXI.Graphics();
  if (lane === 'vault') {
    // Stylized vault bar / stacked coin emblem
    g.roundRect(-9, -7, 18, 14, 3).stroke({ width: 2, color });
    g.circle(0, 0, 3.2).fill(color);
  } else if (lane === 'ward') {
    // Stylized heraldic shield
    g.moveTo(0, -9)
      .lineTo(8, -5)
      .lineTo(7, 3)
      .lineTo(0, 9)
      .lineTo(-7, 3)
      .lineTo(-8, -5)
      .closePath()
      .stroke({ width: 2, color });
    g.moveTo(0, -5).lineTo(0, 5).stroke({ width: 1.5, color });
  } else {
    // Stylized crossed blades / raid diamond
    g.moveTo(-8, -8).lineTo(8, 8).stroke({ width: 2.2, color });
    g.moveTo(8, -8).lineTo(-8, 8).stroke({ width: 2.2, color });
    g.circle(0, 0, 2.5).fill(color);
  }
  return g;
}

export function createTabletopView(
  board: BoardTuning,
  textures: ProceduralTextures,
  callbacks: TabletopCallbacks,
): TabletopView {
  const root = new PIXI.Container();
  root.label = 'tabletop-root';

  const boardGroup = new PIXI.Container();
  boardGroup.label = 'board-group';
  root.addChild(boardGroup);

  const halfW = board.logicalWidth * 0.5;
  const halfH = board.logicalHeight * 0.5;

  // 1. Emerald Felt & Burnished Brass Parlour Surface (static geometry drawn once)
  const feltBackdrop = new PIXI.Graphics();
  // Mahogany outer bezel
  feltBackdrop
    .roundRect(-halfW, -halfH, board.logicalWidth, board.logicalHeight, 22)
    .fill(PALETTE.woodDark)
    .stroke({ width: 3, color: PALETTE.brass });
  // Inner wood rail highlight
  feltBackdrop
    .roundRect(-halfW + 6, -halfH + 6, board.logicalWidth - 12, board.logicalHeight - 12, 18)
    .fill(PALETTE.woodLight);
  // Plush emerald baize
  feltBackdrop
    .roundRect(-halfW + 12, -halfH + 12, board.logicalWidth - 24, board.logicalHeight - 24, 14)
    .fill(PALETTE.feltBase)
    .stroke({ width: 1.8, color: PALETTE.brassDark });
  // Subtle brighter central playing field
  feltBackdrop
    .roundRect(-halfW + 24, -halfH + 22, board.logicalWidth - 48, board.logicalHeight - 44, 10)
    .fill({ color: PALETTE.feltCenter, alpha: 0.45 })
    .stroke({ width: 1, color: PALETTE.brass, alpha: 0.3 });

  // Recessed dice tray
  feltBackdrop
    .roundRect(-130, board.dieTrayY - 47, 260, 102, 16)
    .fill(PALETTE.feltRecess)
    .stroke({ width: 2, color: PALETTE.brassDark });
  feltBackdrop
    .roundRect(-124, board.dieTrayY - 41, 248, 90, 12)
    .stroke({ width: 1, color: PALETTE.brass, alpha: 0.35 });

  boardGroup.addChild(feltBackdrop);

  // 2. Claimed Faces Strip (1..6) + Live Bust Risk Badge (y = -172)
  const stripY = -172;
  const claimedLabel = new PIXI.Text({
    text: 'CLAIMED FACES',
    style: {
      fontFamily: 'Georgia, serif',
      fontSize: 12,
      fontWeight: 'bold',
      fill: PALETTE.goldText,
      letterSpacing: 1,
    },
  });
  claimedLabel.anchor.set(0, 0.5);
  claimedLabel.position.set(-344, stripY);
  boardGroup.addChild(claimedLabel);

  const faceBadges: Array<{
    readonly bg: PIXI.Graphics;
    readonly text: PIXI.BitmapText;
    readonly x: number;
  }> = [];

  for (let face = 1; face <= 6; face++) {
    const x = -194 + (face - 1) * 46;
    const bg = new PIXI.Graphics();
    bg.position.set(x, stripY);
    const text = new PIXI.BitmapText({
      text: `${face}`,
      style: {
        fontFamily: FONT_MONO,
        fontSize: 17,
        fill: PALETTE.ivory,
      },
    });
    text.anchor.set(0.5);
    text.position.set(x, stripY);
    boardGroup.addChild(bg, text);
    faceBadges.push({ bg, text, x });
  }

  const riskBadgeBg = new PIXI.Graphics();
  riskBadgeBg.position.set(250, stripY);
  const riskBadgeText = new PIXI.BitmapText({
    text: 'BUST RISK: 0%',
    style: {
      fontFamily: FONT_MONO,
      fontSize: 14,
      fill: PALETTE.ivory,
    },
  });
  riskBadgeText.anchor.set(0.5);
  riskBadgeText.position.set(250, stripY);
  boardGroup.addChild(riskBadgeBg, riskBadgeText);

  // 3. Left Turn Context Card & Right Lucky Coin Control (y = dieTrayY = -82)
  const statusCard = new PIXI.Container();
  statusCard.position.set(-246, board.dieTrayY);
  const statusCardBg = new PIXI.Graphics();
  statusCardBg
    .roundRect(-94, -44, 188, 88, 12)
    .fill(PALETTE.panelBg)
    .stroke({ width: 1.5, color: PALETTE.brassDark });
  const statusHeading = new PIXI.Text({
    text: 'YOUR TURN',
    style: {
      fontFamily: 'Georgia, serif',
      fontSize: 14,
      fontWeight: 'bold',
      fill: PALETTE.goldText,
    },
  });
  statusHeading.anchor.set(0.5, 0);
  statusHeading.position.set(0, -32);

  const statusPrompt = new PIXI.Text({
    text: 'Roll 2d6 to start',
    style: {
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: 12,
      fill: PALETTE.ivory,
      align: 'center',
      wordWrap: true,
      wordWrapWidth: 168,
    },
  });
  statusPrompt.anchor.set(0.5, 0);
  statusPrompt.position.set(0, -8);
  statusCard.addChild(statusCardBg, statusHeading, statusPrompt);
  boardGroup.addChild(statusCard);

  // Empty-tray subtle prompt (visible when dice are hidden)
  const trayPlaceholder = new PIXI.Text({
    text: 'ROLL 2D6',
    style: {
      fontFamily: 'Georgia, serif',
      fontSize: 14,
      fontWeight: 'bold',
      fill: PALETTE.brass,
      letterSpacing: 2,
    },
  });
  trayPlaceholder.anchor.set(0.5);
  trayPlaceholder.position.set(0, board.dieTrayY);
  trayPlaceholder.alpha = 0.45;
  boardGroup.addChild(trayPlaceholder);

  // Right Lucky Coin Card
  const coinCard = new PIXI.Container();
  coinCard.position.set(246, board.dieTrayY);
  const coinCardBg = new PIXI.Graphics();
  const coinIcon = new PIXI.Sprite(textures.coinActive);
  coinIcon.anchor.set(0.5);
  coinIcon.position.set(-62, -12);

  const coinTitle = new PIXI.Text({
    text: 'LUCKY COIN [C]',
    style: {
      fontFamily: 'Georgia, serif',
      fontSize: 12,
      fontWeight: 'bold',
      fill: PALETTE.goldText,
    },
  });
  coinTitle.anchor.set(0, 0.5);
  coinTitle.position.set(-40, -19);

  const coinCountText = new PIXI.BitmapText({
    text: '2 LEFT',
    style: {
      fontFamily: FONT_MONO,
      fontSize: 14,
      fill: PALETTE.ivory,
    },
  });
  coinCountText.anchor.set(0, 0.5);
  coinCountText.position.set(-40, 1);

  const coinHint = new PIXI.Text({
    text: 'Reroll or rescue bust',
    style: {
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: 11,
      fill: PALETTE.textMuted,
    },
  });
  coinHint.anchor.set(0.5, 0.5);
  coinHint.position.set(0, 26);

  coinCard.addChild(coinCardBg, coinIcon, coinTitle, coinCountText, coinHint);
  coinCard.hitArea = new PIXI.Rectangle(-94, -44, 188, 88);
  let coinCardClickable = false;
  let coinCardHovered = false;

  const redrawCoinCard = () => {
    coinCardBg.clear();
    coinCardBg
      .roundRect(-94, -44, 188, 88, 12)
      .fill(coinCardClickable ? (coinCardHovered ? 0x24402f : 0x1a3526) : PALETTE.panelBg)
      .stroke({
        width: coinCardClickable ? 2.4 : 1.5,
        color: coinCardClickable ? PALETTE.brassBright : PALETTE.brassDark,
      });
  };
  redrawCoinCard();

  coinCard.on('pointerover', () => {
    coinCardHovered = true;
    redrawCoinCard();
  });
  coinCard.on('pointerout', () => {
    coinCardHovered = false;
    redrawCoinCard();
  });
  coinCard.on('pointertap', () => {
    if (coinCardClickable) callbacks.onSpendCoin();
  });
  boardGroup.addChild(coinCard);

  // 4. Three Interactive Action Lanes (VAULT, WARD, RAID) at y = board.laneY (54)
  const laneConfigs: readonly {
    readonly lane: LaneId;
    readonly title: string;
    readonly subtitle: string;
    readonly x: number;
    readonly accent: number;
    readonly darkFill: number;
  }[] = [
    {
      lane: 'vault',
      title: 'VAULT [A]',
      subtitle: 'Gold · +2 per extra',
      x: -board.laneSpacingX,
      accent: PALETTE.goldFill,
      darkFill: 0x1b2d1f,
    },
    {
      lane: 'ward',
      title: 'WARD [S]',
      subtitle: 'Shield · Cap 12',
      x: 0,
      accent: PALETTE.wardTeal,
      darkFill: 0x112b2c,
    },
    {
      lane: 'raid',
      title: 'RAID [D]',
      subtitle: 'Break Shield & Gold',
      x: board.laneSpacingX,
      accent: PALETTE.raidCrimson,
      darkFill: 0x2c1718,
    },
  ];

  const laneFlashOverlays: Record<LaneId, PIXI.Graphics> = {
    vault: new PIXI.Graphics(),
    ward: new PIXI.Graphics(),
    raid: new PIXI.Graphics(),
  };

  const laneCards: Record<LaneId, LaneCardHandle> = {} as Record<LaneId, LaneCardHandle>;

  const redrawLaneCard = (card: LaneCardHandle) => {
    card.bg.clear();
    const fill = card.interactive
      ? card.hovered
        ? card.darkFill + 0x0b0e0b
        : card.darkFill
      : PALETTE.panelBg;
    card.bg
      .roundRect(-109, -60, 218, 120, 12)
      .fill(fill)
      .stroke({
        width: card.interactive ? (card.hovered ? 3 : 2.2) : 1.5,
        color: card.interactive ? card.accent : PALETTE.brassDark,
      });
    // Token trough at bottom (matches board.laneTokenOffsetY = 36)
    card.bg
      .roundRect(-96, 12, 192, 40, 8)
      .fill(PALETTE.feltRecess)
      .stroke({ width: 1, color: card.accent, alpha: 0.25 });
  };

  for (let i = 0; i < laneConfigs.length; i++) {
    const cfg = laneConfigs[i]!;
    const cardRoot = new PIXI.Container();
    cardRoot.label = `lane-${cfg.lane}`;
    cardRoot.position.set(cfg.x, board.laneY);

    const bg = new PIXI.Graphics();
    const icon = drawLaneIcon(cfg.lane, cfg.accent);
    icon.position.set(-84, -38);

    const titleText = new PIXI.Text({
      text: cfg.title,
      style: {
        fontFamily: 'Georgia, serif',
        fontSize: 15,
        fontWeight: 'bold',
        fill: cfg.accent,
      },
    });
    titleText.anchor.set(0, 0.5);
    titleText.position.set(-68, -38);

    const subtotalText = new PIXI.BitmapText({
      text: '+0',
      style: {
        fontFamily: FONT_MONO,
        fontSize: 18,
        fill: PALETTE.ivory,
      },
    });
    subtotalText.anchor.set(1, 0.5);
    subtotalText.position.set(94, -38);

    const previewText = new PIXI.Text({
      text: cfg.subtitle,
      style: {
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: 12,
        fontWeight: '600',
        fill: PALETTE.textMuted,
      },
    });
    previewText.anchor.set(0.5, 0.5);
    previewText.position.set(0, -9);

    const flash = laneFlashOverlays[cfg.lane];
    flash
      .roundRect(-109, -60, 218, 120, 12)
      .fill({ color: cfg.accent, alpha: 0.35 });
    flash.alpha = 0;
    flash.eventMode = 'none';

    cardRoot.addChild(bg, icon, titleText, subtotalText, previewText, flash);
    cardRoot.hitArea = new PIXI.Rectangle(-109, -60, 218, 120);

    const handle: LaneCardHandle = {
      lane: cfg.lane,
      root: cardRoot,
      bg,
      subtotalText,
      previewText,
      accent: cfg.accent,
      darkFill: cfg.darkFill,
      hovered: false,
      interactive: false,
    };
    redrawLaneCard(handle);

    cardRoot.on('pointerover', () => {
      handle.hovered = true;
      redrawLaneCard(handle);
    });
    cardRoot.on('pointerout', () => {
      handle.hovered = false;
      redrawLaneCard(handle);
    });
    cardRoot.on('pointertap', () => {
      if (handle.interactive) callbacks.onAssignLane(cfg.lane);
    });

    laneCards[cfg.lane] = handle;
    boardGroup.addChild(cardRoot);
  }

  // 5. Dedicated ECS RenderSync layers mounted directly above tray & lanes
  const diceLayer = new PIXI.Container();
  diceLayer.label = 'ecs-dice-layer';
  boardGroup.addChild(diceLayer);

  const laneTokenLayer = new PIXI.Container();
  laneTokenLayer.label = 'ecs-lane-token-layer';
  boardGroup.addChild(laneTokenLayer);

  // 6. Bottom Primary & Secondary Action Buttons (y = +158)
  const makeActionButton = (
    x: number,
    y: number,
    width: number,
    height: number,
    initialLabel: string,
    onTap: () => void,
  ): ActionButtonHandle => {
    const btnRoot = new PIXI.Container();
    btnRoot.position.set(x, y);
    const bg = new PIXI.Graphics();
    const label = new PIXI.Text({
      text: initialLabel,
      style: {
        fontFamily: 'Georgia, serif',
        fontSize: 15,
        fontWeight: 'bold',
        fill: PALETTE.inkDark,
      },
    });
    label.anchor.set(0.5);
    btnRoot.addChild(bg, label);
    btnRoot.hitArea = new PIXI.Rectangle(-width * 0.5, -height * 0.5, width, height);

    const handle: ActionButtonHandle = {
      root: btnRoot,
      bg,
      label,
      width,
      height,
      enabled: false,
      hovered: false,
      fillColor: PALETTE.panelDisabled,
      strokeColor: PALETTE.brassDark,
      textColor: PALETTE.textMuted,
    };

    const draw = () => {
      bg.clear();
      const fill = handle.enabled && handle.hovered ? handle.strokeColor : handle.fillColor;
      bg.roundRect(-width * 0.5, -height * 0.5, width, height, 10)
        .fill(fill)
        .stroke({ width: handle.enabled ? 2.2 : 1.4, color: handle.strokeColor });
      label.style.fill = handle.textColor;
    };
    draw();

    btnRoot.on('pointerover', () => {
      handle.hovered = true;
      draw();
    });
    btnRoot.on('pointerout', () => {
      handle.hovered = false;
      draw();
    });
    btnRoot.on('pointertap', () => {
      if (handle.enabled) onTap();
    });

    boardGroup.addChild(btnRoot);
    return handle;
  };

  const redrawButton = (
    btn: ActionButtonHandle,
    text: string,
    enabled: boolean,
    fillColor: number,
    strokeColor: number,
    textColor: number,
  ) => {
    btn.enabled = enabled;
    btn.fillColor = fillColor;
    btn.strokeColor = strokeColor;
    btn.textColor = textColor;
    btn.label.text = text;
    btn.root.eventMode = enabled ? 'static' : 'none';
    btn.root.cursor = enabled ? 'pointer' : 'default';
    btn.bg.clear();
    const fill = enabled && btn.hovered ? strokeColor : fillColor;
    btn.bg
      .roundRect(-btn.width * 0.5, -btn.height * 0.5, btn.width, btn.height, 10)
      .fill(fill)
      .stroke({ width: enabled ? 2.2 : 1.4, color: strokeColor });
    btn.label.style.fill = textColor;
  };

  const primaryBtn = makeActionButton(
    -118,
    154,
    220,
    42,
    'ROLL DICE [Space]',
    callbacks.onPrimaryAction,
  );
  const secondaryBtn = makeActionButton(
    118,
    154,
    220,
    42,
    'BANK TURN [B]',
    callbacks.onSecondaryAction,
  );

  // 7. Single-line Last Action Footer (y = +190)
  const footerText = new PIXI.Text({
    text: formatSummaryLine(null),
    style: {
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: 11.5,
      fill: PALETTE.textMuted,
      align: 'center',
    },
  });
  footerText.anchor.set(0.5);
  footerText.position.set(0, 190);
  boardGroup.addChild(footerText);

  // 8. Dedicated FX Layer on top of board
  const fxLayer = new PIXI.Container();
  fxLayer.label = 'tabletop-fx-layer';
  fxLayer.eventMode = 'none';
  boardGroup.addChild(fxLayer);

  let baseX = 0;
  let baseY = 0;
  let offsetX = 0;
  let offsetY = 0;

  return {
    root,
    diceLayer,
    laneTokenLayer,
    fxLayer,
    setBoardOffset(dx: number, dy: number): void {
      offsetX = dx;
      offsetY = dy;
      boardGroup.position.set(baseX + offsetX, baseY + offsetY);
    },
    flashLane(lane: LaneId, alpha: number): void {
      laneFlashOverlays[lane].alpha = Math.max(0, Math.min(1, alpha));
    },
    layout(viewportWidth: number, viewportHeight: number, topInset: number): void {
      const availW = Math.max(320, viewportWidth - 24);
      const availH = Math.max(220, viewportHeight - topInset - 14);
      const scale = Math.min(availW / board.logicalWidth, availH / board.logicalHeight);
      boardGroup.scale.set(scale);
      baseX = viewportWidth * 0.5;
      baseY = topInset + (viewportHeight - topInset) * 0.5;
      boardGroup.position.set(baseX + offsetX, baseY + offsetY);
    },
    update(state: ViewStateSnapshot): void {
      const { flow, turnPhase, turn, match, bustPercent, previews } = state;
      const isPlaying = flow._tag === 'Playing';
      const isPlayerTurn = isPlaying && turn.activeSide === 'player';

      // Claimed faces strip
      const claimedSet = new Set(turn.claimedFaces);
      const activeAccent = turn.activeSide === 'player' ? PALETTE.goldFill : PALETTE.aiCrimson;
      for (let i = 0; i < 6; i++) {
        const face = i + 1;
        const badge = faceBadges[i]!;
        const isClaimed = claimedSet.has(face);
        badge.bg.clear();
        badge.bg
          .roundRect(-18, -14, 36, 28, 7)
          .fill(isClaimed ? activeAccent : PALETTE.feltRecess)
          .stroke({
            width: isClaimed ? 1.8 : 1.2,
            color: isClaimed ? PALETTE.brassBright : PALETTE.brassDark,
          });
        badge.text.tint = isClaimed ? PALETTE.inkDark : PALETTE.textMuted;
      }

      // Risk badge
      const rColor = riskBadgeColor(bustPercent);
      riskBadgeBg.clear();
      riskBadgeBg
        .roundRect(-84, -15, 168, 30, 8)
        .fill(PALETTE.panelBg)
        .stroke({ width: 1.8, color: rColor });
      riskBadgeText.text = `BUST RISK: ${bustPercent}%`;
      riskBadgeText.tint = bustPercent >= 44 ? PALETTE.ivory : PALETTE.goldText;

      // Tray placeholder hidden when dice visible
      const anyDieVisible = state.dice.some((d) => d.visual.visible);
      trayPlaceholder.visible = !anyDieVisible;

      // Turn context card
      if (flow._tag !== 'Playing') {
        statusHeading.text = flow._tag === 'Title' ? 'GILDED STAKES' : flow._tag === 'Paused' ? 'PAUSED' : 'MATCH COMPLETE';
        statusHeading.style.fill = PALETTE.goldText;
        statusPrompt.text = 'Parlour table ready.';
      } else if (turn.activeSide === 'ai') {
        statusHeading.text = 'BROKER TURN';
        statusHeading.style.fill = PALETTE.aiCrimsonBright;
        if (turnPhase._tag === 'ReadyToRoll') statusPrompt.text = 'The Broker prepares to roll...';
        else if (turnPhase._tag === 'ChooseSlot') statusPrompt.text = 'The Broker weighs a lane...';
        else if (turnPhase._tag === 'DecidePushOrBank') statusPrompt.text = 'Push or Bank? Broker decides...';
        else statusPrompt.text = 'Broker considers a Lucky Coin...';
      } else {
        statusHeading.text = 'YOUR TURN';
        statusHeading.style.fill = PALETTE.goldText;
        if (turnPhase._tag === 'ReadyToRoll') {
          statusPrompt.text = 'Roll 2d6 to begin your turn.';
        } else if (turnPhase._tag === 'ChooseSlot') {
          statusPrompt.text = turnPhase.isDoubles
            ? 'DOUBLES +2 SURGE! Slot into Vault, Ward, or Raid.'
            : 'Pick a valid die [1/2], then slot into a lane [A/S/D].';
        } else if (turnPhase._tag === 'DecidePushOrBank') {
          statusPrompt.text = `Push for more (${bustPercent}% bust) or Bank safely.`;
        } else {
          statusPrompt.text = 'BOTH FACES CLAIMED! Rescue with Lucky Coin or Accept Bust.';
        }
      }

      // Lucky Coin control
      const playerCoins = match.player.luckyCoins;
      const canSpendCoin =
        isPlayerTurn &&
        !turn.coinUsedThisRoll &&
        playerCoins > 0 &&
        (turnPhase._tag === 'ChooseSlot' || turnPhase._tag === 'BustRescue');
      coinCardClickable = canSpendCoin;
      coinCard.eventMode = canSpendCoin ? 'static' : 'none';
      coinCard.cursor = canSpendCoin ? 'pointer' : 'default';
      coinIcon.texture = playerCoins > 0 ? textures.coinActive : textures.coinSpent;
      coinCountText.text = `${playerCoins} LEFT`;
      coinCountText.tint = playerCoins > 0 ? PALETTE.brassBright : PALETTE.textMuted;
      coinHint.text = turn.coinUsedThisRoll
        ? '1 Coin limit used this roll'
        : playerCoins === 0
          ? 'No Lucky Coins left'
          : turnPhase._tag === 'BustRescue'
            ? 'Click or [C] to RESCUE!'
            : 'Reroll 2d6 or rescue bust';
      redrawCoinCard();

      // Action Lanes
      const lanesInteractive = isPlayerTurn && turnPhase._tag === 'ChooseSlot';
      const subtotals: Record<LaneId, number> = {
        vault: turn.pendingVault,
        ward: turn.pendingWard,
        raid: turn.pendingRaid,
      };
      const defaultSubs: Record<LaneId, string> = {
        vault: 'Gold · +2 per extra',
        ward: 'Shield · Cap 12',
        raid: 'Break Shield & Gold',
      };

      const laneIds: readonly LaneId[] = ['vault', 'ward', 'raid'];
      for (let i = 0; i < laneIds.length; i++) {
        const lane = laneIds[i]!;
        const card = laneCards[lane];
        card.interactive = lanesInteractive;
        card.root.eventMode = lanesInteractive ? 'static' : 'none';
        card.root.cursor = lanesInteractive ? 'pointer' : 'default';
        card.subtotalText.text = `+${subtotals[lane]}`;
        card.subtotalText.tint = subtotals[lane] > 0 ? card.accent : PALETTE.textMuted;

        if (previews !== null && isPlaying) {
          const p = previews[lane];
          if (lane === 'vault') {
            const tags: string[] = [];
            if (p.chainBonus > 0) tags.push(`+${p.chainBonus} chain`);
            if (p.doublesBonus > 0) tags.push(`+${p.doublesBonus} surge`);
            card.previewText.text =
              tags.length > 0 ? `Slot: +${p.gain} Gold (${tags.join(', ')})` : `Slot: +${p.gain} Gold`;
            card.previewText.style.fill = PALETTE.goldText;
          } else if (lane === 'ward') {
            card.previewText.text =
              p.effectiveDelta > 0
                ? `Slot: +${p.effectiveDelta} Shield${p.doublesBonus > 0 ? ' (+2 surge)' : ''}`
                : 'Shield at cap (12/12)';
            card.previewText.style.fill = p.effectiveDelta > 0 ? PALETTE.wardTeal : PALETTE.textMuted;
          } else {
            const hitWord = p.effectiveDelta === 1 ? 'hit' : 'hits';
            card.previewText.text =
              p.effectiveDelta > 0
                ? `Slot: +${p.gain} Raid (${p.effectiveDelta} ${hitWord})`
                : `Slot: +${p.gain} Raid (0 exposed)`;
            card.previewText.style.fill =
              p.effectiveDelta > 0 ? PALETTE.aiCrimsonBright : PALETTE.textMuted;
          }
        } else {
          card.previewText.text = defaultSubs[lane];
          card.previewText.style.fill = PALETTE.textMuted;
        }
        redrawLaneCard(card);
      }

      // Bottom Primary & Secondary Buttons
      if (!isPlayerTurn) {
        redrawButton(
          primaryBtn,
          turn.activeSide === 'ai' && isPlaying ? 'BROKER ACTING...' : 'ROLL DICE [Space]',
          false,
          PALETTE.panelDisabled,
          PALETTE.brassDark,
          PALETTE.textMuted,
        );
        redrawButton(
          secondaryBtn,
          'BANK TURN [B]',
          false,
          PALETTE.panelDisabled,
          PALETTE.brassDark,
          PALETTE.textMuted,
        );
      } else if (turnPhase._tag === 'ReadyToRoll') {
        redrawButton(
          primaryBtn,
          'ROLL DICE [Space]',
          true,
          PALETTE.goldFill,
          PALETTE.brassBright,
          PALETTE.inkDark,
        );
        redrawButton(
          secondaryBtn,
          'BANK TURN [B]',
          false,
          PALETTE.panelDisabled,
          PALETTE.brassDark,
          PALETTE.textMuted,
        );
      } else if (turnPhase._tag === 'ChooseSlot') {
        redrawButton(
          primaryBtn,
          'SELECT A LANE [A/S/D]',
          false,
          PALETTE.panelDisabled,
          PALETTE.brassDark,
          PALETTE.goldText,
        );
        redrawButton(
          secondaryBtn,
          canSpendCoin ? 'REROLL COIN [C]' : 'BANK TURN [B]',
          canSpendCoin,
          canSpendCoin ? 0x2c4a35 : PALETTE.panelDisabled,
          canSpendCoin ? PALETTE.brassBright : PALETTE.brassDark,
          canSpendCoin ? PALETTE.brassBright : PALETTE.textMuted,
        );
      } else if (turnPhase._tag === 'DecidePushOrBank') {
        const summaryParts: string[] = [];
        if (turn.pendingVault > 0) summaryParts.push(`+${turn.pendingVault}G`);
        if (turn.pendingWard > 0) summaryParts.push(`+${turn.pendingWard}S`);
        if (turn.pendingRaid > 0) summaryParts.push(`${turn.pendingRaid}R`);
        const bankTag = summaryParts.length > 0 ? summaryParts.join(' ') : 'TURN';

        redrawButton(
          primaryBtn,
          `PUSH (${bustPercent}%) [Space]`,
          true,
          PALETTE.goldFill,
          PALETTE.brassBright,
          PALETTE.inkDark,
        );
        redrawButton(
          secondaryBtn,
          `BANK ${bankTag} [B]`,
          true,
          0x1c694c,
          PALETTE.brassBright,
          PALETTE.ivory,
        );
      } else {
        // BustRescue
        redrawButton(
          primaryBtn,
          'ACCEPT BUST [Space]',
          true,
          PALETTE.raidCrimsonDark,
          PALETTE.raidCrimson,
          PALETTE.ivory,
        );
        redrawButton(
          secondaryBtn,
          'RESCUE COIN [C]',
          canSpendCoin,
          canSpendCoin ? PALETTE.goldFill : PALETTE.panelDisabled,
          canSpendCoin ? PALETTE.brassBright : PALETTE.brassDark,
          canSpendCoin ? PALETTE.inkDark : PALETTE.textMuted,
        );
      }

      // Footer summary line
      footerText.text = formatSummaryLine(turn.lastSummary);
    },
    dispose(): void {
      root.destroy({ children: true });
    },
  };
}
