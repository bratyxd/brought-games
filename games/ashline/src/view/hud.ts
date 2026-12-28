import { PIXI } from 'brought/render';
import {
  DEFAULT_TUNING,
  type ContextPromptCode,
  type ViewStateSnapshot,
} from '../sim/index.ts';

export interface HudCallbacks {
  readonly onRallyBot: (slot: 1 | 2 | 3) => void;
  readonly onToggleMute: () => void;
  readonly onToggleReducedMotion: () => void;
  readonly onTogglePause: () => void;
}

export interface AshlineHud {
  readonly container: PIXI.Container;
  layout(viewportWidth: number, viewportHeight: number): void;
  sync(view: ViewStateSnapshot): void;
  dispose(): void;
}

const CONTEXT_PROMPT_TEXT: Readonly<Record<ContextPromptCode, string>> = {
  none: 'WASD MOVE | E USE | 1-3/CLICK RALLY',
  downed: 'DOWNED! FIXER COMING TO REVIVE',
  operating_helm: 'HELM: W/S LANE | A/D THROT | Q EXIT',
  operating_turret: 'TURRET: AIM + SPACE/CLICK | Q EXIT',
  operating_harpoon: 'HARPOON: SPACE/CLICK SNAG | Q EXIT',
  operating_vent: 'VENT: HOLD SPACE/CLICK | Q EXIT',
  operating_furnace: 'FURNACE: BRING COAL | Q EXIT',
  revive_ally: 'HOLD E / SPACE: REVIVE CREW',
  extinguish_fire: 'HOLD E / SPACE: EXTINGUISH FIRE',
  patch_breach: 'HOLD E / SPACE: PATCH BREACH',
  pickup_coal: 'E: SCOOP COAL FOR BOILER',
  pickup_extinguisher: 'E: GRAB FIRE EXTINGUISHER',
  pickup_wrench: 'E: GRAB REPAIR WRENCH',
  feed_furnace: 'E: STOKE COAL INTO FURNACE',
  need_coal_for_furnace: 'FETCH COAL FROM CARGO (LEFT)',
  enter_helm: 'E: MAN HELM (LANE & THROTTLE)',
  enter_turret: 'E: MAN CANNON TURRET',
  enter_harpoon: 'E: MAN HARPOON SALVAGE WINCH',
  enter_vent: 'E: MAN STEAM VENT VALVE',
};

interface BotCardWidget {
  readonly root: PIXI.Container;
  readonly bg: PIXI.Graphics;
  readonly stripe: PIXI.Graphics;
  readonly title: PIXI.BitmapText;
  readonly status: PIXI.BitmapText;
  readonly hpBg: PIXI.Graphics;
  readonly hpFill: PIXI.Graphics;
  readonly slot: 1 | 2 | 3;
  readonly color: number;
  readonly name: string;
}

const THROTTLE_NAMES = ['CRAWL', 'HALF', 'CRUISE', 'OVERDRV'] as const;

export function createAshlineHud(
  hudLayer: PIXI.Container,
  callbacks: HudCallbacks,
): AshlineHud {
  const container = new PIXI.Container();
  container.visible = false;
  hudLayer.addChild(container);

  // ── Top Telemetry Bar (54px) ──────────────────────────────────────────
  const topBar = new PIXI.Container();
  topBar.eventMode = 'passive';
  const topBg = new PIXI.Graphics();
  topBar.addChild(topBg);

  const makeGauge = (labelStr: string, accent: number) => {
    const root = new PIXI.Container();
    root.eventMode = 'none';
    const title = new PIXI.BitmapText({
      text: labelStr,
      style: { fontFamily: 'monospace', fontSize: 10, fill: accent },
    });
    title.position.set(0, 6);

    const value = new PIXI.BitmapText({
      text: '',
      style: { fontFamily: 'monospace', fontSize: 11, fill: 0xf8fafc },
    });
    value.anchor.set(1, 0);
    value.position.set(118, 5);

    const barBg = new PIXI.Graphics();
    const barFill = new PIXI.Graphics();
    root.addChild(title, value, barBg, barFill);
    topBar.addChild(root);
    return { root, title, value, barBg, barFill, width: 118 };
  };

  const hullGauge = makeGauge('HULL', 0x4ade80);
  const steamGauge = makeGauge('STEAM', 0x38bdf8);
  const heatGauge = makeGauge('HEAT', 0xff6b2b);
  const distGauge = makeGauge('ROUTE', 0xfacc15);

  const econGroup = new PIXI.Container();
  econGroup.eventMode = 'none';
  const econTop = new PIXI.BitmapText({
    text: 'COAL 0  SCRAP 0',
    style: { fontFamily: 'monospace', fontSize: 11, fill: 0xf5e6b8 },
  });
  econTop.position.set(0, 7);
  const econBot = new PIXI.BitmapText({
    text: 'CRUISE  LN 2',
    style: { fontFamily: 'monospace', fontSize: 10, fill: 0x94a3b8 },
  });
  econBot.position.set(0, 26);
  econGroup.addChild(econTop, econBot);
  topBar.addChild(econGroup);

  const makeTopBtn = (labelStr: string, onClick: () => void) => {
    const btn = new PIXI.Container();
    btn.eventMode = 'static';
    btn.cursor = 'pointer';
    const bg = new PIXI.Graphics()
      .roundRect(0, 0, 28, 28, 4)
      .fill(0x282321)
      .stroke({ width: 1, color: 0x6b5c4d });
    const txt = new PIXI.BitmapText({
      text: labelStr,
      style: { fontFamily: 'monospace', fontSize: 11, fill: 0xf5e6b8 },
    });
    txt.anchor.set(0.5, 0.5);
    txt.position.set(14, 14);
    btn.addChild(bg, txt);
    btn.on('pointertap', onClick);
    topBar.addChild(btn);
    return { btn, bg, txt };
  };

  const muteBtn = makeTopBtn('M', callbacks.onToggleMute);
  const motionBtn = makeTopBtn('V', callbacks.onToggleReducedMotion);
  const pauseBtn = makeTopBtn('||', callbacks.onTogglePause);

  // ── Bottom Crew Rally & Prompt Bar (54px) ─────────────────────────────
  const botBar = new PIXI.Container();
  botBar.eventMode = 'passive';
  const botBg = new PIXI.Graphics();
  botBar.addChild(botBg);

  const botDefs: ReadonlyArray<{ readonly slot: 1 | 2 | 3; readonly name: string; readonly color: number }> = [
    { slot: 1, name: '[1] STOKER', color: 0xff6b2b },
    { slot: 2, name: '[2] GUNNER', color: 0x38bdf8 },
    { slot: 3, name: '[3] FIXER', color: 0x2dd4bf },
  ];

  const botCards: BotCardWidget[] = [];
  for (const def of botDefs) {
    const root = new PIXI.Container();
    root.eventMode = 'static';
    root.cursor = 'pointer';
    const bg = new PIXI.Graphics();
    const stripe = new PIXI.Graphics();
    const title = new PIXI.BitmapText({
      text: def.name,
      style: { fontFamily: 'monospace', fontSize: 10, fill: def.color },
    });
    title.position.set(10, 5);

    const status = new PIXI.BitmapText({
      text: 'READY',
      style: { fontFamily: 'monospace', fontSize: 10, fill: 0xe2e8f0 },
    });
    status.position.set(10, 19);

    const hpBg = new PIXI.Graphics();
    const hpFill = new PIXI.Graphics();
    root.addChild(bg, stripe, title, status, hpBg, hpFill);
    root.on('pointertap', () => callbacks.onRallyBot(def.slot));
    botBar.addChild(root);

    botCards.push({
      root,
      bg,
      stripe,
      title,
      status,
      hpBg,
      hpFill,
      slot: def.slot,
      color: def.color,
      name: def.name,
    });
  }

  const promptBox = new PIXI.Container();
  promptBox.eventMode = 'none';
  const promptBg = new PIXI.Graphics();
  const promptText = new PIXI.BitmapText({
    text: CONTEXT_PROMPT_TEXT.none,
    style: { fontFamily: 'monospace', fontSize: 10, fill: 0xf5e6b8 },
  });
  promptText.position.set(10, 6);

  const alertText = new PIXI.BitmapText({
    text: '',
    style: { fontFamily: 'monospace', fontSize: 10, fill: 0xfca5a5 },
  });
  alertText.position.set(10, 22);
  promptBox.addChild(promptBg, promptText, alertText);
  botBar.addChild(promptBox);

  container.addChild(topBar, botBar);

  let cardWidth = 170;

  const drawBarTrack = (g: PIXI.Graphics, width: number) => {
    g.clear();
    g.roundRect(0, 23, width, 12, 3).fill(0x0f0e0d).stroke({ width: 1, color: 0x443c37 });
  };

  const drawBarFill = (g: PIXI.Graphics, width: number, ratio: number, color: number) => {
    const r = Math.max(0, Math.min(1, ratio));
    g.clear();
    if (r > 0.005) {
      g.roundRect(1.5, 24.5, Math.max(2, (width - 3) * r), 9, 2).fill(color);
    }
  };

  const layout = (viewportWidth: number, viewportHeight: number): void => {
    const w = Math.max(640, viewportWidth);
    const h = Math.max(420, viewportHeight);
    const topH = 52;
    const botH = 52;

    topBg.clear();
    topBg.rect(0, 0, w, topH).fill({ color: 0x161413, alpha: 0.94 });
    topBg.rect(0, topH - 2, w, 2).fill(0x8c6729);

    botBar.position.set(0, h - botH);
    botBg.clear();
    botBg.rect(0, 0, w, botH).fill({ color: 0x161413, alpha: 0.94 });
    botBg.rect(0, 0, w, 2).fill(0x8c6729);

    // Top bar responsive column math (guaranteed zero overlap at 800px AND 1280px+)
    const rightBtnsW = 104;
    const econW = w >= 1040 ? 176 : 138;
    const pad = 10;
    const gap = 10;
    const gaugesTotalW = Math.max(360, w - rightBtnsW - econW - pad * 2 - gap * 4);
    const smallGaugeW = Math.floor(gaugesTotalW * 0.23);
    const routeGaugeW = gaugesTotalW - smallGaugeW * 3;

    const gauges = [
      { g: hullGauge, width: smallGaugeW },
      { g: steamGauge, width: smallGaugeW },
      { g: heatGauge, width: smallGaugeW },
      { g: distGauge, width: routeGaugeW },
    ] as const;

    let cursorX = pad;
    for (const item of gauges) {
      item.g.width = item.width;
      item.g.root.position.set(cursorX, 4);
      item.g.value.position.set(item.width, 5);
      drawBarTrack(item.g.barBg, item.width);
      cursorX += item.width + gap;
    }

    econGroup.position.set(cursorX, 4);

    const btnStartX = w - rightBtnsW + 6;
    muteBtn.btn.position.set(btnStartX, 12);
    motionBtn.btn.position.set(btnStartX + 32, 12);
    pauseBtn.btn.position.set(btnStartX + 64, 12);

    // Bottom bar responsive math: 3 bot cards on left, prompt+alerts on right
    const promptMinW = w >= 1080 ? 440 : 256;
    cardWidth = Math.min(184, Math.max(132, Math.floor((w - promptMinW - 32) / 3)));
    let bx = pad;
    for (const card of botCards) {
      card.root.position.set(bx, 6);
      card.bg.clear();
      card.bg
        .roundRect(0, 0, cardWidth, 40, 4)
        .fill(0x231f1d)
        .stroke({ width: 1, color: 0x524841 });
      card.stripe.clear();
      card.stripe.roundRect(0, 0, 5, 40, 2).fill(card.color);
      card.hpBg.clear();
      card.hpBg.rect(10, 33, cardWidth - 18, 4).fill(0x111010);
      bx += cardWidth + 6;
    }

    const promptX = bx + 4;
    const promptW = Math.max(180, w - promptX - pad);
    promptBox.position.set(promptX, 6);
    promptBg.clear();
    promptBg
      .roundRect(0, 0, promptW, 40, 4)
      .fill(0x1f1c1a)
      .stroke({ width: 1, color: 0x4b423b });
  };

  const sync = (view: ViewStateSnapshot): void => {
    const visible = view.flow === 'Running' || view.flow === 'Paused';
    container.visible = visible;
    if (!visible) {
      return;
    }

    // Hull gauge
    const hullRatio = view.campaign.maxHull > 0 ? view.campaign.hull / view.campaign.maxHull : 0;
    const hullColor = hullRatio > 0.5 ? 0x22c55e : hullRatio > 0.25 ? 0xf59e0b : 0xef4444;
    hullGauge.value.text = `${Math.ceil(view.campaign.hull)}/${Math.round(view.campaign.maxHull)}`;
    drawBarFill(hullGauge.barFill, hullGauge.width, hullRatio, hullColor);

    // Steam gauge
    const steamRatio = view.train.maxSteam > 0 ? view.train.steamPressure / view.train.maxSteam : 0;
    steamGauge.value.text = `${Math.round(view.train.steamPressure)}/${Math.round(view.train.maxSteam)}`;
    drawBarFill(steamGauge.barFill, steamGauge.width, steamRatio, 0x38bdf8);

    // Boiler Heat gauge
    const heatRatio = view.train.boilerHeat / DEFAULT_TUNING.boiler.maxHeat;
    const heatColor =
      view.train.boilerHeat >= DEFAULT_TUNING.boiler.overheatThreshold
        ? 0xef4444
        : view.train.boilerHeat >= 60
          ? 0xf59e0b
          : 0xff6b2b;
    heatGauge.value.text =
      view.train.meltdownRemainingSec !== null
        ? `MELT ${view.train.meltdownRemainingSec.toFixed(1)}s`
        : `${Math.round(view.train.boilerHeat)}%`;
    drawBarFill(heatGauge.barFill, heatGauge.width, heatRatio, heatColor);

    // Route progress gauge
    const distRatio =
      view.train.targetDistanceMeters > 0
        ? view.train.distanceMeters / view.train.targetDistanceMeters
        : 0;
    distGauge.title.text = `TO ${view.train.destinationTownName.toUpperCase().slice(0, 10)}`;
    distGauge.value.text = `${Math.round(view.train.distanceMeters)}/${Math.round(view.train.targetDistanceMeters)}m`;
    drawBarFill(distGauge.barFill, distGauge.width, distRatio, 0xfacc15);

    // Economy & throttle
    econTop.text = `COAL ${view.campaign.fuel}  SCR ${view.campaign.scrap}`;
    econBot.text = `${THROTTLE_NAMES[view.train.throttle]}  LN ${view.train.lane + 1}/3`;

    // Utility button indicators
    muteBtn.txt.text = view.settings.muted ? 'M*' : 'M';
    muteBtn.txt.tint = view.settings.muted ? 0xef4444 : 0xf5e6b8;
    motionBtn.txt.text = view.settings.reducedMotion ? 'V*' : 'V';
    motionBtn.txt.tint = view.settings.reducedMotion ? 0x38bdf8 : 0xf5e6b8;

    // 3 Bot Cards
    for (const card of botCards) {
      const bot = view.crew.find((c) => c.slot === card.slot);
      if (!bot) {
        card.status.text = 'OFFLINE';
        continue;
      }
      let statusStr: string;
      if (bot.stateTag === 'Downed') {
        statusStr = 'DOWNED!';
      } else if (bot.operatingStation !== null) {
        statusStr = `AT ${bot.operatingStation.replace('_', ' ').toUpperCase()}`;
      } else if (bot.stateTag === 'Working') {
        statusStr = 'WORKING';
      } else if (bot.carried !== 'none') {
        statusStr = `CARRY ${bot.carried.toUpperCase()}`;
      } else if (bot.hasOrder) {
        statusStr = 'RALLYING';
      } else {
        statusStr = 'STANDBY';
      }
      card.status.text = statusStr;
      card.status.tint = bot.stateTag === 'Downed' ? 0xfca5a5 : bot.hasOrder ? 0xfde047 : 0xe2e8f0;

      const hpRatio = bot.maxHp > 0 ? Math.max(0, Math.min(1, bot.hp / bot.maxHp)) : 0;
      card.hpFill.clear();
      if (hpRatio > 0.01) {
        card.hpFill
          .rect(10, 33, (cardWidth - 18) * hpRatio, 4)
          .fill(hpRatio > 0.4 ? 0x22c55e : 0xf43f5e);
      }
    }

    // Context prompt & live crisis summary (strictly static text!)
    promptText.text = CONTEXT_PROMPT_TEXT[view.contextPromptCode];

    const alerts: string[] = [];
    if (view.train.meltdownRemainingSec !== null) {
      alerts.push(`MELTDOWN ${view.train.meltdownRemainingSec.toFixed(1)}s!`);
    } else if (view.train.boilerHeat >= DEFAULT_TUNING.boiler.overheatThreshold) {
      alerts.push('BOILER OVERHEAT');
    }
    if (view.activeFires > 0) alerts.push(`FIRES:${view.activeFires}`);
    if (view.activeBreaches > 0) alerts.push(`BREACH:${view.activeBreaches}`);
    if (view.activeRaiders > 0) alerts.push(`RAIDERS:${view.activeRaiders}`);

    const player = view.crew.find((c) => c.isPlayer);
    if (alerts.length > 0) {
      alertText.text = alerts.join('  |  ');
      alertText.tint = 0xfca5a5;
    } else if (player && player.carried !== 'none') {
      alertText.text = `HOLDING: ${player.carried.toUpperCase()} (Q DROP)`;
      alertText.tint = 0x7dd3fc;
    } else {
      alertText.text = `CONTRACT: ${view.train.activeLegName.toUpperCase()}`;
      alertText.tint = 0x94a3b8;
    }
  };

  return {
    container,
    layout,
    sync,
    dispose(): void {
      container.destroy({ children: true });
    },
  };
}
