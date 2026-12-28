import { getDesktopBridge, isDesktopRuntime } from 'brought/core';
import { PIXI } from 'brought/render';
import {
  DEFAULT_TUNING,
  getDiscountedCost,
  getUpgradeBaseCost,
  type UpgradeKey,
  type ViewStateSnapshot,
} from '../sim/index.ts';
import type { SavedRunSummary } from './persistence.ts';

export interface OverlayCallbacks {
  readonly onContinueSaved: () => void;
  readonly onNewRun: () => void;
  readonly onSelectLeg: (legId: string) => void;
  readonly onDepartLeg: () => void;
  readonly onBuyRepairHull: () => void;
  readonly onBuyFuel: () => void;
  readonly onBuyUpgrade: (upgrade: UpgradeKey) => void;
  readonly onOpenRouteMap: () => void;
  readonly onRetryLeg: () => void;
  readonly onResume: () => void;
  readonly onReturnTitle: () => void;
  readonly onToggleMute: () => void;
  readonly onToggleReducedMotion: () => void;
}

export interface AshlineOverlays {
  readonly container: PIXI.Container;
  layout(viewportWidth: number, viewportHeight: number): void;
  sync(view: ViewStateSnapshot, savedSummary: SavedRunSummary | null): void;
  dispose(): void;
}

function makeButton(options: {
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly subLabel?: string;
  readonly accent?: number;
  readonly fill?: number;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}): PIXI.Container {
  const { width, height, label, subLabel, accent = 0xc9953b, fill = 0x2a2421, disabled = false, onClick } =
    options;
  const root = new PIXI.Container();
  const bg = new PIXI.Graphics();

  const draw = (hovered: boolean) => {
    bg.clear();
    bg.roundRect(0, 0, width, height, 6)
      .fill(disabled ? 0x1d1a19 : hovered ? 0x38302c : fill)
      .stroke({ width: hovered && !disabled ? 2 : 1.5, color: disabled ? 0x3b3532 : accent });
  };
  draw(false);
  root.addChild(bg);

  const mainText = new PIXI.Text({
    text: label,
    style: {
      fontFamily: 'Consolas, monospace',
      fontSize: subLabel ? 14 : 15,
      fontWeight: 'bold',
      fill: disabled ? 0x64748b : 0xf5e6b8,
    },
  });
  mainText.anchor.set(0.5, 0.5);
  mainText.position.set(width * 0.5, subLabel ? height * 0.36 : height * 0.5);
  root.addChild(mainText);

  if (subLabel) {
    const sub = new PIXI.Text({
      text: subLabel,
      style: {
        fontFamily: 'Consolas, monospace',
        fontSize: 11,
        fill: disabled ? 0x475569 : 0xcbd5e1,
      },
    });
    sub.anchor.set(0.5, 0.5);
    sub.position.set(width * 0.5, height * 0.72);
    root.addChild(sub);
  }

  if (!disabled) {
    root.eventMode = 'static';
    root.cursor = 'pointer';
    root.on('pointerover', () => draw(true));
    root.on('pointerout', () => draw(false));
    root.on('pointertap', onClick);
  } else {
    root.eventMode = 'none';
  }

  return root;
}

function makeStars(count: number, max = 3): string {
  return '*'.repeat(count) + '-'.repeat(Math.max(0, max - count));
}

export function createAshlineOverlays(
  hudLayer: PIXI.Container,
  callbacks: OverlayCallbacks,
): AshlineOverlays {
  const container = new PIXI.Container();
  hudLayer.addChild(container);

  const backdrop = new PIXI.Graphics();
  backdrop.eventMode = 'static'; // Intercepts clicks so menus don't click through to world
  const panelRoot = new PIXI.Container();
  container.addChild(backdrop, panelRoot);

  let viewportW = 1280;
  let viewportH = 720;
  let lastRenderKey = '';
  let lastView: ViewStateSnapshot | null = null;
  let lastSaved: SavedRunSummary | null = null;

  const quitDesktop = () => {
    const bridge = getDesktopBridge();
    if (bridge) {
      void bridge.quit();
    }
  };

  const clearPanel = () => {
    const children = panelRoot.removeChildren();
    for (const child of children) {
      child.destroy({ children: true });
    }
  };

  const buildPanelFrame = (w: number, h: number, borderColor = 0xc9953b): PIXI.Container => {
    const card = new PIXI.Container();
    card.position.set(Math.round((viewportW - w) * 0.5), Math.round((viewportH - h) * 0.5));
    const frame = new PIXI.Graphics()
      .roundRect(0, 0, w, h, 8)
      .fill({ color: 0x171413, alpha: 0.96 })
      .stroke({ width: 2, color: borderColor });
    card.addChild(frame);
    panelRoot.addChild(card);
    return card;
  };

  const renderTitle = (savedSummary: SavedRunSummary | null) => {
    const w = Math.min(640, viewportW - 36);
    const h = Math.min(430, viewportH - 44);
    const card = buildPanelFrame(w, h, 0xc9953b);

    const title = new PIXI.Text({
      text: 'ASHLINE',
      style: {
        fontFamily: 'Georgia, serif',
        fontSize: w >= 560 ? 52 : 42,
        fontWeight: 'bold',
        letterSpacing: 6,
        fill: 0xf5e6b8,
      },
    });
    title.anchor.set(0.5, 0);
    title.position.set(w * 0.5, 24);
    card.addChild(title);

    const subtitle = new PIXI.Text({
      text: 'MOVING FRONTIER STEAM EXPRESS',
      style: {
        fontFamily: 'Consolas, monospace',
        fontSize: 13,
        letterSpacing: 2,
        fill: 0xff8c42,
      },
    });
    subtitle.anchor.set(0.5, 0);
    subtitle.position.set(w * 0.5, w >= 560 ? 84 : 74);
    card.addChild(subtitle);

    const desc = new PIXI.Text({
      text: 'Command a 4-car armored steam train across the Ash Wastes alongside 3 AI crew bots.\nSwitch tracks, stoke & vent the boiler, blast raiders, harpoon salvage, and upgrade at Frontier Outposts.',
      style: {
        fontFamily: 'Consolas, monospace',
        fontSize: 12,
        fill: 0xcbd5e1,
        align: 'center',
        wordWrap: true,
        wordWrapWidth: w - 56,
        lineHeight: 18,
      },
    });
    desc.anchor.set(0.5, 0);
    desc.position.set(w * 0.5, 114);
    card.addChild(desc);

    const btnW = Math.min(340, w - 72);
    let btnY = 178;

    if (savedSummary) {
      const contBtn = makeButton({
        width: btnW,
        height: 52,
        label: 'CONTINUE SAVED TRAIN',
        subLabel: `${savedSummary.townName} | Legs ${savedSummary.legsCompleted} | Scrap ${savedSummary.scrap} | Coal ${savedSummary.fuel}`,
        accent: 0x38bdf8,
        fill: 0x1d2b36,
        onClick: callbacks.onContinueSaved,
      });
      contBtn.position.set((w - btnW) * 0.5, btnY);
      card.addChild(contBtn);
      btnY += 62;
    }

    const newBtn = makeButton({
      width: btnW,
      height: 46,
      label: savedSummary ? 'START NEW RUN' : 'DEPART FRONTIER (NEW RUN)',
      accent: 0xe6a835,
      fill: 0x33261b,
      onClick: callbacks.onNewRun,
    });
    newBtn.position.set((w - btnW) * 0.5, btnY);
    card.addChild(newBtn);
    btnY += 56;

    if (isDesktopRuntime()) {
      const quitBtn = makeButton({
        width: btnW,
        height: 36,
        label: 'QUIT DESKTOP',
        accent: 0x64748b,
        fill: 0x221f1e,
        onClick: quitDesktop,
      });
      quitBtn.position.set((w - btnW) * 0.5, btnY);
      card.addChild(quitBtn);
    }

    const controlsLine = new PIXI.Text({
      text: 'WASD Move/Helm  |  E Use/Interact  |  Space/Click Fire & Vent\n1/2/3 or Click Rally Bots  |  P Pause  |  M Mute  |  V Reduced Motion',
      style: {
        fontFamily: 'Consolas, monospace',
        fontSize: 11,
        fill: 0x94a3b8,
        align: 'center',
        lineHeight: 16,
      },
    });
    controlsLine.anchor.set(0.5, 1);
    controlsLine.position.set(w * 0.5, h - 16);
    card.addChild(controlsLine);
  };

  const renderRouteMap = (view: ViewStateSnapshot) => {
    const w = Math.min(920, viewportW - 28);
    const h = Math.min(540, viewportH - 28);
    const card = buildPanelFrame(w, h, 0xc9953b);
    const pad = 16;

    const header = new PIXI.Text({
      text: `FRONTIER ROUTE MAP  --  ${view.campaign.currentTownName.toUpperCase()}`,
      style: {
        fontFamily: 'Consolas, monospace',
        fontSize: w >= 820 ? 18 : 15,
        fontWeight: 'bold',
        fill: 0xf5e6b8,
      },
    });
    header.position.set(pad, 14);
    card.addChild(header);

    const statusLine = new PIXI.Text({
      text: `HULL ${Math.round(view.campaign.hull)}/${Math.round(view.campaign.maxHull)}  |  COAL ${view.campaign.fuel}/${view.campaign.maxFuel}  |  SCRAP ${view.campaign.scrap}  |  LEGS ${view.campaign.legsCompleted}${view.campaign.frontierConnected ? '  |  NETWORK RESTORED' : ''}`,
      style: {
        fontFamily: 'Consolas, monospace',
        fontSize: 11,
        fill: view.campaign.frontierConnected ? 0x4ade80 : 0x38bdf8,
      },
    });
    statusLine.position.set(pad, 38);
    card.addChild(statusLine);

    // Map canvas panel (top section)
    const mapX = pad;
    const mapY = 60;
    const mapW = w - pad * 2;
    const mapH = Math.min(200, Math.floor(h * 0.37));
    const mapFrame = new PIXI.Graphics()
      .roundRect(mapX, mapY, mapW, mapH, 6)
      .fill(0x211d1b)
      .stroke({ width: 1, color: 0x4a413b });
    card.addChild(mapFrame);

    const selectedLeg =
      view.frontier.outgoingLegs.find((l) => l.id === view.campaign.selectedLegId) ??
      view.frontier.outgoingLegs[0];

    // Draw rail connections between towns
    const railsGfx = new PIXI.Graphics();
    const townPos = new Map<string, { readonly x: number; readonly y: number }>();
    for (const town of view.frontier.towns) {
      townPos.set(town.id, {
        x: mapX + 46 + town.x * (mapW - 92),
        y: mapY + 26 + town.y * (mapH - 58),
      });
    }

    const railPairs: readonly (readonly [string, string])[] = [
      ['cinderpost', 'rustwater'],
      ['cinderpost', 'slagworks'],
      ['rustwater', 'brimstone'],
      ['slagworks', 'brimstone'],
      ['brimstone', 'ironspire'],
      ['slagworks', 'ironspire'],
    ];

    for (const [a, b] of railPairs) {
      const pa = townPos.get(a);
      const pb = townPos.get(b);
      if (!pa || !pb) continue;
      const isSelectedEdge =
        selectedLeg !== undefined &&
        ((selectedLeg.fromTownId === a && selectedLeg.toTownId === b) ||
          (selectedLeg.fromTownId === b && selectedLeg.toTownId === a));
      railsGfx
        .moveTo(pa.x, pa.y)
        .lineTo(pb.x, pb.y)
        .stroke({
          width: isSelectedEdge ? 4 : 2,
          color: isSelectedEdge ? 0xfacc15 : 0x5c534c,
        });
    }
    card.addChild(railsGfx);

    // Draw town nodes
    for (const town of view.frontier.towns) {
      const pos = townPos.get(town.id)!;
      const isCurrent = town.id === view.campaign.currentTownId;
      const isTarget = selectedLeg?.toTownId === town.id;
      const prosp = view.campaign.townProsperity[town.id];
      const outgoingToTown = view.frontier.outgoingLegs.find((l) => l.toTownId === town.id);

      const node = new PIXI.Container();
      node.position.set(pos.x, pos.y);
      const circle = new PIXI.Graphics()
        .circle(0, 0, isCurrent ? 12 : isTarget ? 11 : 9)
        .fill(isCurrent ? 0xfacc15 : isTarget ? 0x38bdf8 : prosp > 0 ? 0x2dd4bf : 0x475569)
        .stroke({ width: 2, color: 0x0f0e0d });
      node.addChild(circle);

      const nameTxt = new PIXI.Text({
        text: `${town.name.split(' ')[0]} [${makeStars(prosp)}]`,
        style: {
          fontFamily: 'Consolas, monospace',
          fontSize: 10,
          fontWeight: isCurrent || isTarget ? 'bold' : 'normal',
          fill: isCurrent ? 0xfde047 : isTarget ? 0x7dd3fc : 0xe2e8f0,
        },
      });
      nameTxt.anchor.set(0.5, 0);
      nameTxt.position.set(0, 14);
      node.addChild(nameTxt);

      if (outgoingToTown) {
        node.eventMode = 'static';
        node.cursor = 'pointer';
        node.hitArea = new PIXI.Circle(0, 0, 22);
        node.on('pointertap', () => callbacks.onSelectLeg(outgoingToTown.id));
      }
      card.addChild(node);
    }

    // Outgoing Contracts List
    const listY = mapY + mapH + 12;
    const legsTitle = new PIXI.Text({
      text: 'AVAILABLE CARGO CONTRACTS (CLICK TO SELECT):',
      style: { fontFamily: 'Consolas, monospace', fontSize: 11, fill: 0x94a3b8 },
    });
    legsTitle.position.set(pad, listY);
    card.addChild(legsTitle);

    const legs = view.frontier.outgoingLegs;
    const cols = legs.length;
    const cardGap = 10;
    const legCardW = Math.floor((mapW - cardGap * Math.max(0, cols - 1)) / Math.max(1, cols));
    const legCardH = Math.max(122, h - listY - 82);

    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i]!;
      const isSelected = leg.id === selectedLeg?.id;
      const destTown = view.frontier.towns.find((t) => t.id === leg.toTownId);
      const lx = pad + i * (legCardW + cardGap);
      const ly = listY + 18;

      const legNode = new PIXI.Container();
      legNode.position.set(lx, ly);
      legNode.eventMode = 'static';
      legNode.cursor = 'pointer';

      const legBg = new PIXI.Graphics()
        .roundRect(0, 0, legCardW, legCardH, 6)
        .fill(isSelected ? 0x2c251f : 0x1e1b19)
        .stroke({ width: isSelected ? 2 : 1, color: isSelected ? 0xfacc15 : 0x4b423b });
      legNode.addChild(legBg);

      const diffTag = leg.difficulty === 1 ? 'TIER I' : leg.difficulty === 2 ? 'TIER II' : 'TIER III';
      const titleTxt = new PIXI.Text({
        text: `TO ${(destTown?.name ?? leg.toTownId).toUpperCase()}`,
        style: {
          fontFamily: 'Consolas, monospace',
          fontSize: 12,
          fontWeight: 'bold',
          fill: isSelected ? 0xfde047 : 0xf5e6b8,
        },
      });
      titleTxt.position.set(10, 8);

      const contractTxt = new PIXI.Text({
        text: `${leg.contractName}\n${leg.distanceMeters}m | ${diffTag}`,
        style: {
          fontFamily: 'Consolas, monospace',
          fontSize: 11,
          fill: 0xcbd5e1,
          lineHeight: 15,
        },
      });
      contractTxt.position.set(10, 28);

      const rewardTxt = new PIXI.Text({
        text: `PAYOUT: +${leg.rewardScrap} SCRAP  +${leg.rewardFuel} COAL`,
        style: { fontFamily: 'Consolas, monospace', fontSize: 11, fill: 0x4ade80 },
      });
      rewardTxt.position.set(10, 64);

      const hazardTxt = new PIXI.Text({
        text: `THREATS: Raiders ${leg.hazardProfile.gunTruckRatio >= 0.45 ? 'HIGH' : 'MOD'} | Heat +${leg.hazardProfile.ambientHeat.toFixed(1)}`,
        style: { fontFamily: 'Consolas, monospace', fontSize: 10, fill: 0xff8c42 },
      });
      hazardTxt.position.set(10, 86);

      legNode.addChild(titleTxt, contractTxt, rewardTxt, hazardTxt);
      legNode.on('pointertap', () => callbacks.onSelectLeg(leg.id));
      card.addChild(legNode);
    }

    // Bottom buttons
    const btnY = h - 52;
    const departBtn = makeButton({
      width: 240,
      height: 38,
      label: 'DEPART EXPRESS [ENTER]',
      accent: 0xfacc15,
      fill: 0x3b2b18,
      onClick: callbacks.onDepartLeg,
    });
    departBtn.position.set(w - pad - 240, btnY);
    card.addChild(departBtn);

    const backBtn = makeButton({
      width: 150,
      height: 38,
      label: 'TITLE SCREEN',
      accent: 0x64748b,
      fill: 0x221f1e,
      onClick: callbacks.onReturnTitle,
    });
    backBtn.position.set(pad, btnY);
    card.addChild(backBtn);
  };

  const renderWorkshop = (view: ViewStateSnapshot) => {
    const w = Math.min(860, viewportW - 28);
    const h = Math.min(530, viewportH - 28);
    const card = buildPanelFrame(w, h, 0x2dd4bf);
    const pad = 16;

    const prosp = view.campaign.townProsperity[view.campaign.currentTownId];
    const discountPct = Math.round(prosp * DEFAULT_TUNING.campaign.prosperityDiscountPerTier * 100);

    const header = new PIXI.Text({
      text: `OUTPOST WORKSHOP  --  ${view.campaign.currentTownName.toUpperCase()}`,
      style: {
        fontFamily: 'Consolas, monospace',
        fontSize: w >= 780 ? 18 : 15,
        fontWeight: 'bold',
        fill: 0xf5e6b8,
      },
    });
    header.position.set(pad, 12);
    card.addChild(header);

    const arrivalNote =
      view.campaign.lastRewardScrap > 0
        ? `CONTRACT CLEARED: +${view.campaign.lastRewardScrap} SCRAP, +${view.campaign.lastRewardFuel} COAL  |  `
        : '';
    const sub = new PIXI.Text({
      text: `${arrivalNote}PROSPERITY [${makeStars(prosp)}] (${discountPct}% OFF)  |  SCRAP ${view.campaign.scrap}  |  COAL ${view.campaign.fuel}/${view.campaign.maxFuel}  |  HULL ${Math.round(view.campaign.hull)}/${Math.round(view.campaign.maxHull)}`,
      style: {
        fontFamily: 'Consolas, monospace',
        fontSize: 11,
        fill: 0x7dd3fc,
        wordWrap: true,
        wordWrapWidth: w - pad * 2,
      },
    });
    sub.position.set(pad, 36);
    card.addChild(sub);

    if (view.campaign.frontierConnected) {
      const milestone = new PIXI.Text({
        text: 'MILESTONE ACHIEVED: FRONTIER RAIL NETWORK RESTORED!',
        style: { fontFamily: 'Consolas, monospace', fontSize: 11, fontWeight: 'bold', fill: 0x4ade80 },
      });
      milestone.position.set(pad, 56);
      card.addChild(milestone);
    }

    const gridTop = view.campaign.frontierConnected ? 78 : 66;
    const cols = 2;
    const gap = 10;
    const cellW = Math.floor((w - pad * 2 - gap) / cols);
    const cellH = Math.min(110, Math.floor((h - gridTop - 68 - gap * 2) / 3));

    const repairCost = getDiscountedCost(DEFAULT_TUNING.campaign.repairHullCost, prosp, DEFAULT_TUNING);
    const fuelCost = getDiscountedCost(DEFAULT_TUNING.campaign.buyFuelCost, prosp, DEFAULT_TUNING);

    interface ShopItem {
      readonly title: string;
      readonly detail: string;
      readonly costLabel: string;
      readonly accent: number;
      readonly disabled: boolean;
      readonly onClick: () => void;
    }

    const makeUpgradeItem = (
      key: UpgradeKey,
      name: string,
      benefit: string,
      accent: number,
    ): ShopItem => {
      const lv = view.campaign.upgrades[key];
      const base = getUpgradeBaseCost(key, lv, DEFAULT_TUNING);
      const cost = base !== null ? getDiscountedCost(base, prosp, DEFAULT_TUNING) : null;
      return {
        title: `${name}  LV ${lv}/${DEFAULT_TUNING.campaign.maxUpgradeLevel}`,
        detail: benefit,
        costLabel: cost === null ? 'MAXED' : `UPGRADE (${cost} SCRAP)`,
        accent,
        disabled: cost === null || view.campaign.scrap < cost,
        onClick: () => callbacks.onBuyUpgrade(key),
      };
    };

    const items: readonly ShopItem[] = [
      {
        title: `REPAIR HULL  (${Math.round(view.campaign.hull)}/${Math.round(view.campaign.maxHull)})`,
        detail: `Weld armor plates (+${DEFAULT_TUNING.campaign.repairHullAmount} Hull)`,
        costLabel:
          view.campaign.hull >= view.campaign.maxHull ? 'FULL HULL' : `REPAIR (${repairCost} SCRAP)`,
        accent: 0x4ade80,
        disabled: view.campaign.hull >= view.campaign.maxHull || view.campaign.scrap < repairCost,
        onClick: callbacks.onBuyRepairHull,
      },
      {
        title: `RESUPPLY COAL  (${view.campaign.fuel}/${view.campaign.maxFuel})`,
        detail: `Load hopper coal (+${DEFAULT_TUNING.campaign.buyFuelAmount} Coal)`,
        costLabel:
          view.campaign.fuel >= view.campaign.maxFuel ? 'FULL COAL' : `BUY COAL (${fuelCost} SCRAP)`,
        accent: 0xf59e0b,
        disabled: view.campaign.fuel >= view.campaign.maxFuel || view.campaign.scrap < fuelCost,
        onClick: callbacks.onBuyFuel,
      },
      makeUpgradeItem('boiler', 'BOILER CORE', '+15 Max Steam, +6 Coal Yield, -2 Heat', 0xff6b2b),
      makeUpgradeItem('turret', 'CANNON TURRET', '+8 Shell Damage & Faster Reload', 0x38bdf8),
      makeUpgradeItem('armor', 'RIVETED ARMOR', '+30 Max Hull & Lower Breach Chance', 0x2dd4bf),
      makeUpgradeItem('harpoon', 'HARPOON WINCH', '+38 Range, Faster Reel, +25% Scrap', 0xfacc15),
    ];

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx]!;
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const ix = pad + col * (cellW + gap);
      const iy = gridTop + row * (cellH + gap);

      const box = new PIXI.Container();
      box.position.set(ix, iy);
      const bg = new PIXI.Graphics()
        .roundRect(0, 0, cellW, cellH, 6)
        .fill(0x211d1b)
        .stroke({ width: 1, color: 0x4b423b });
      box.addChild(bg);

      const t = new PIXI.Text({
        text: item.title,
        style: { fontFamily: 'Consolas, monospace', fontSize: 12, fontWeight: 'bold', fill: item.accent },
      });
      t.position.set(10, 8);

      const d = new PIXI.Text({
        text: item.detail,
        style: { fontFamily: 'Consolas, monospace', fontSize: 10, fill: 0xcbd5e1 },
      });
      d.position.set(10, 26);

      const buyBtn = makeButton({
        width: cellW - 20,
        height: Math.min(34, cellH - 50),
        label: item.costLabel,
        accent: item.accent,
        fill: 0x2c2623,
        disabled: item.disabled,
        onClick: item.onClick,
      });
      buyBtn.position.set(10, cellH - Math.min(34, cellH - 50) - 8);

      box.addChild(t, d, buyBtn);
      card.addChild(box);
    }

    const btnY = h - 50;
    const nextBtn = makeButton({
      width: 240,
      height: 36,
      label: 'NEXT ROUTE MAP [ENTER]',
      accent: 0xfacc15,
      fill: 0x3b2b18,
      onClick: callbacks.onOpenRouteMap,
    });
    nextBtn.position.set(w - pad - 240, btnY);
    card.addChild(nextBtn);

    const titleBtn = makeButton({
      width: 150,
      height: 36,
      label: 'TITLE SCREEN',
      accent: 0x64748b,
      fill: 0x221f1e,
      onClick: callbacks.onReturnTitle,
    });
    titleBtn.position.set(pad, btnY);
    card.addChild(titleBtn);
  };

  const renderPaused = (view: ViewStateSnapshot) => {
    const w = Math.min(400, viewportW - 36);
    const h = Math.min(isDesktopRuntime() ? 404 : 362, viewportH - 36);
    const card = buildPanelFrame(w, h, 0xc9953b);

    const header = new PIXI.Text({
      text: 'PAUSED',
      style: { fontFamily: 'Georgia, serif', fontSize: 28, fontWeight: 'bold', fill: 0xf5e6b8 },
    });
    header.anchor.set(0.5, 0);
    header.position.set(w * 0.5, 18);
    card.addChild(header);

    const btnW = w - 56;
    const rows: Array<{ readonly label: string; readonly accent: number; readonly onClick: () => void }> = [
      { label: 'RESUME EXPRESS [P / ESC]', accent: 0x4ade80, onClick: callbacks.onResume },
      { label: 'RETRY CURRENT LEG', accent: 0xfacc15, onClick: callbacks.onRetryLeg },
      { label: 'RETURN TO OUTPOST MAP', accent: 0x38bdf8, onClick: callbacks.onOpenRouteMap },
      {
        label: `AUDIO: ${view.settings.muted ? 'MUTED' : 'ON'} [M]`,
        accent: 0x94a3b8,
        onClick: callbacks.onToggleMute,
      },
      {
        label: `REDUCED MOTION: ${view.settings.reducedMotion ? 'ON' : 'OFF'} [V]`,
        accent: 0x94a3b8,
        onClick: callbacks.onToggleReducedMotion,
      },
      { label: 'RETURN TO TITLE', accent: 0x64748b, onClick: callbacks.onReturnTitle },
    ];
    if (isDesktopRuntime()) {
      rows.push({ label: 'QUIT DESKTOP', accent: 0xef4444, onClick: quitDesktop });
    }

    let y = 64;
    for (const row of rows) {
      const btn = makeButton({
        width: btnW,
        height: 36,
        label: row.label,
        accent: row.accent,
        fill: 0x25211f,
        onClick: row.onClick,
      });
      btn.position.set(28, y);
      card.addChild(btn);
      y += 44;
    }
  };

  const renderWrecked = (view: ViewStateSnapshot) => {
    const w = Math.min(520, viewportW - 36);
    const h = Math.min(370, viewportH - 36);
    const card = buildPanelFrame(w, h, 0xef4444);

    const causeTitle =
      view.wreckCause === 'meltdown' ? 'BOILER MELTDOWN' : 'TRAIN HULL SHATTERED';
    const causeSub =
      view.wreckCause === 'meltdown'
        ? 'Unvented firebox heat ruptured the main boiler.'
        : 'Armored hull integrity fell to zero in the Ash Wastes.';

    const header = new PIXI.Text({
      text: causeTitle,
      style: { fontFamily: 'Georgia, serif', fontSize: 28, fontWeight: 'bold', fill: 0xfca5a5 },
    });
    header.anchor.set(0.5, 0);
    header.position.set(w * 0.5, 22);
    card.addChild(header);

    const sub = new PIXI.Text({
      text: causeSub,
      style: { fontFamily: 'Consolas, monospace', fontSize: 12, fill: 0xe2e8f0 },
    });
    sub.anchor.set(0.5, 0);
    sub.position.set(w * 0.5, 62);
    card.addChild(sub);

    const stats = new PIXI.Text({
      text: [
        `DISTANCE: ${Math.round(view.train.distanceMeters)} / ${Math.round(view.train.targetDistanceMeters)} m`,
        `RAIDERS DESTROYED: ${view.train.legRaidersDestroyed}   |   SALVAGE SNAGGED: ${view.train.legSalvageSnagged}`,
        `OUTPOST UPGRADES & TOWN PROSPERITY STAY INTACT ON RETRY`,
      ].join('\n'),
      style: {
        fontFamily: 'Consolas, monospace',
        fontSize: 12,
        fill: 0xcbd5e1,
        align: 'center',
        lineHeight: 20,
      },
    });
    stats.anchor.set(0.5, 0);
    stats.position.set(w * 0.5, 98);
    card.addChild(stats);

    const btnW = Math.min(300, w - 64);
    const retryBtn = makeButton({
      width: btnW,
      height: 44,
      label: 'RETRY LEG [ENTER]',
      accent: 0xfacc15,
      fill: 0x3b2b18,
      onClick: callbacks.onRetryLeg,
    });
    retryBtn.position.set((w - btnW) * 0.5, 182);

    const mapBtn = makeButton({
      width: btnW,
      height: 38,
      label: 'OUTPOST ROUTE MAP',
      accent: 0x38bdf8,
      fill: 0x1d2b36,
      onClick: callbacks.onOpenRouteMap,
    });
    mapBtn.position.set((w - btnW) * 0.5, 236);

    const newBtn = makeButton({
      width: btnW,
      height: 36,
      label: 'NEW RUN (RESET CAMPAIGN)',
      accent: 0x64748b,
      fill: 0x221f1e,
      onClick: callbacks.onNewRun,
    });
    newBtn.position.set((w - btnW) * 0.5, 284);

    card.addChild(retryBtn, mapBtn, newBtn);
  };

  const rebuild = (view: ViewStateSnapshot, savedSummary: SavedRunSummary | null) => {
    clearPanel();
    const show = view.flow !== 'Running';
    container.visible = show;
    if (!show) {
      return;
    }

    backdrop.clear();
    backdrop
      .rect(0, 0, viewportW, viewportH)
      .fill({ color: 0x0b0a09, alpha: view.flow === 'Paused' ? 0.56 : 0.72 });

    switch (view.flow) {
      case 'Title':
        renderTitle(savedSummary);
        break;
      case 'RouteMap':
        renderRouteMap(view);
        break;
      case 'Workshop':
        renderWorkshop(view);
        break;
      case 'Paused':
        renderPaused(view);
        break;
      case 'Wrecked':
        renderWrecked(view);
        break;
    }
  };

  const computeRenderKey = (
    view: ViewStateSnapshot,
    savedSummary: SavedRunSummary | null,
  ): string => {
    if (view.flow === 'Running') {
      return 'Running';
    }
    const c = view.campaign;
    const savedKey = savedSummary
      ? `${savedSummary.townId}:${savedSummary.legsCompleted}:${savedSummary.scrap}`
      : 'none';
    return [
      view.flow,
      view.wreckCause ?? '',
      viewportW,
      viewportH,
      c.currentTownId,
      c.selectedLegId,
      c.scrap,
      c.fuel,
      Math.round(c.hull),
      Math.round(c.maxHull),
      c.upgrades.boiler,
      c.upgrades.turret,
      c.upgrades.armor,
      c.upgrades.harpoon,
      c.legsCompleted,
      c.frontierConnected ? 1 : 0,
      view.settings.muted ? 1 : 0,
      view.settings.reducedMotion ? 1 : 0,
      savedKey,
    ].join('|');
  };

  return {
    container,

    layout(w: number, h: number): void {
      viewportW = Math.max(320, Math.round(w));
      viewportH = Math.max(240, Math.round(h));
      lastRenderKey = '';
      if (lastView) {
        rebuild(lastView, lastSaved);
        lastRenderKey = computeRenderKey(lastView, lastSaved);
      }
    },

    sync(view: ViewStateSnapshot, savedSummary: SavedRunSummary | null): void {
      lastView = view;
      lastSaved = savedSummary;
      const key = computeRenderKey(view, savedSummary);
      if (key !== lastRenderKey) {
        lastRenderKey = key;
        rebuild(view, savedSummary);
      }
    },

    dispose(): void {
      clearPanel();
      container.destroy({ children: true });
    },
  };
}
