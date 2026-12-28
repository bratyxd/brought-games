import { PIXI } from 'brought/render';
import type { BroughtDesktopBridge, BroughtRendererBackend } from 'brought';
import type { HudViewModel } from '../sim/index.ts';

export interface PrismHudCallbacks {
  readonly onTogglePause: () => void;
  readonly onRestart: () => void;
  readonly onQuitDesktop?: () => void;
}

export interface PrismHudHandle {
  update(model: HudViewModel, fps: number): void;
  layout(width: number, height: number): void;
  dispose(): void;
}

interface HudButton {
  readonly container: PIXI.Container;
  readonly label: PIXI.BitmapText;
  readonly width: number;
  readonly height: number;
  setLabel(text: string): void;
}

function createHudButton(
  text: string,
  width: number,
  height: number,
  accentColor: number,
  onPress: () => void,
): HudButton {
  const container = new PIXI.Container();
  container.eventMode = 'static';
  container.cursor = 'pointer';
  container.hitArea = new PIXI.Rectangle(0, 0, width, height);

  const idleBg = new PIXI.Graphics()
    .roundRect(0, 0, width, height, 8)
    .fill({ color: 0x0f172a, alpha: 0.84 })
    .stroke({ width: 1.5, color: accentColor, alpha: 0.78 });

  const hoverBg = new PIXI.Graphics()
    .roundRect(0, 0, width, height, 8)
    .fill({ color: 0x1e293b, alpha: 0.94 })
    .stroke({ width: 1.5, color: accentColor, alpha: 1 });
  hoverBg.visible = false;

  const label = new PIXI.BitmapText({
    text,
    style: {
      fontFamily: 'monospace',
      fontSize: 13,
      fill: 0xf1f5f9,
    },
  });
  label.anchor.set(0.5);
  label.position.set(width * 0.5, height * 0.5);

  container.addChild(idleBg, hoverBg, label);

  container.on('pointerover', () => {
    idleBg.visible = false;
    hoverBg.visible = true;
  });
  container.on('pointerout', () => {
    idleBg.visible = true;
    hoverBg.visible = false;
  });
  container.on('pointertap', (event) => {
    event.stopPropagation();
    if (event.button !== 0) {
      return;
    }
    onPress();
  });

  return {
    container,
    label,
    width,
    height,
    setLabel(nextText: string): void {
      label.text = nextText;
    },
  };
}

export function createPrismHud(
  hudLayer: PIXI.Container,
  backend: BroughtRendererBackend,
  desktopBridge: BroughtDesktopBridge | null,
  callbacks: PrismHudCallbacks,
): PrismHudHandle {
  const root = new PIXI.Container({ label: 'prism-hud-root' });
  hudLayer.addChild(root);

  // ── Top-Left Telemetry & Combat Panel (passive) ───────────────────────
  const leftPanel = new PIXI.Container({ label: 'hud-left' });
  leftPanel.eventMode = 'none';
  leftPanel.interactiveChildren = false;

  const leftCard = new PIXI.Graphics()
    .roundRect(0, 0, 268, 134, 12)
    .fill({ color: 0x091122, alpha: 0.76 })
    .stroke({ width: 1, color: 0x38bdf8, alpha: 0.35 });

  const titleText = new PIXI.BitmapText({
    text: 'PRISM ORBIT',
    style: { fontFamily: 'monospace', fontSize: 15, fill: 0x7dd3fc },
  });
  titleText.position.set(14, 10);

  const scoreText = new PIXI.BitmapText({
    text: 'SCORE 0   BEST 0',
    style: { fontFamily: 'monospace', fontSize: 14, fill: 0xf8fafc },
  });
  scoreText.position.set(14, 32);

  const waveText = new PIXI.BitmapText({
    text: 'WAVE 1   KILLS 0/6   x1',
    style: { fontFamily: 'monospace', fontSize: 12, fill: 0xcbd5e1 },
  });
  waveText.position.set(14, 54);

  const hpLabel = new PIXI.BitmapText({
    text: 'SHIELD',
    style: { fontFamily: 'monospace', fontSize: 11, fill: 0x94a3b8 },
  });
  hpLabel.position.set(14, 78);

  const hpPips: PIXI.Graphics[] = [];
  for (let i = 0; i < 5; i++) {
    const pip = new PIXI.Graphics().roundRect(0, 0, 26, 10, 3).fill(0x38bdf8);
    pip.position.set(76 + i * 32, 79);
    hpPips.push(pip);
  }

  const pulseLabel = new PIXI.BitmapText({
    text: 'PULSE',
    style: { fontFamily: 'monospace', fontSize: 11, fill: 0x94a3b8 },
  });
  pulseLabel.position.set(14, 103);

  const pulseTrack = new PIXI.Graphics()
    .roundRect(76, 104, 174, 10, 4)
    .fill({ color: 0x1e293b, alpha: 0.9 })
    .stroke({ width: 1, color: 0x334155, alpha: 0.9 });

  const pulseFill = new PIXI.Graphics().roundRect(0, 0, 170, 6, 3).fill(0x38bdf8);
  pulseFill.position.set(78, 106);

  leftPanel.addChild(
    leftCard,
    titleText,
    scoreText,
    waveText,
    hpLabel,
    ...hpPips,
    pulseLabel,
    pulseTrack,
    pulseFill,
  );
  root.addChild(leftPanel);

  // ── Top-Right Backend Telemetry & Interactive Controls ────────────────
  const rightPanel = new PIXI.Container({ label: 'hud-right' });

  const backendColor = backend === 'webgpu' ? 0x34d399 : 0xfbbf24;
  const statusBadge = new PIXI.Container();
  statusBadge.eventMode = 'none';
  statusBadge.interactiveChildren = false;

  const statusBg = new PIXI.Graphics()
    .roundRect(0, 0, 214, 34, 9)
    .fill({ color: 0x091122, alpha: 0.78 })
    .stroke({ width: 1, color: backendColor, alpha: 0.5 });

  const statusText = new PIXI.BitmapText({
    text: `${backend.toUpperCase()} | 60 FPS`,
    style: { fontFamily: 'monospace', fontSize: 13, fill: backendColor },
  });
  statusText.anchor.set(0.5);
  statusText.position.set(107, 17);
  statusBadge.addChild(statusBg, statusText);

  const pauseButton = createHudButton('PAUSE [P]', 102, 32, 0x38bdf8, callbacks.onTogglePause);
  pauseButton.container.position.set(0, 42);

  const restartButton = createHudButton('RESET [R]', 102, 32, 0xf59e0b, callbacks.onRestart);
  restartButton.container.position.set(112, 42);

  rightPanel.addChild(statusBadge, pauseButton.container, restartButton.container);

  if (desktopBridge !== null && callbacks.onQuitDesktop !== undefined) {
    const quitButton = createHudButton('QUIT', 214, 28, 0xf43f5e, callbacks.onQuitDesktop);
    quitButton.container.position.set(0, 82);
    rightPanel.addChild(quitButton.container);
  }

  root.addChild(rightPanel);

  // ── Bottom Restrained Controls Strip (passive) ────────────────────────
  const controlsBar = new PIXI.Container({ label: 'hud-controls' });
  controlsBar.eventMode = 'none';
  controlsBar.interactiveChildren = false;

  const controlsHint = desktopBridge !== null
    ? 'WASD/ARROWS Move  |  MOUSE Aim  |  SPACE/RMB Pulse  |  P Pause  |  R Reset  |  F11 Fullscreen'
    : 'WASD/ARROWS Move  |  MOUSE Aim  |  SPACE/RMB Pulse  |  P Pause  |  R Reset';

  const controlsText = new PIXI.BitmapText({
    text: controlsHint,
    style: { fontFamily: 'monospace', fontSize: 12, fill: 0x94a3b8 },
  });
  controlsText.anchor.set(0.5, 0.5);

  const barWidth = Math.max(480, Math.ceil(controlsText.width) + 32);
  const controlsBg = new PIXI.Graphics()
    .roundRect(-barWidth * 0.5, -16, barWidth, 32, 10)
    .fill({ color: 0x091122, alpha: 0.72 })
    .stroke({ width: 1, color: 0x334155, alpha: 0.65 });

  controlsBar.addChild(controlsBg, controlsText);
  root.addChild(controlsBar);

  // ── Centered Modal Overlay (Pause / Game Over) ────────────────────────
  const overlay = new PIXI.Container({ label: 'hud-modal-overlay' });
  overlay.visible = false;

  const modalBackdrop = new PIXI.Graphics();
  modalBackdrop.eventMode = 'static';
  modalBackdrop.on('pointertap', (event) => {
    event.stopPropagation();
  });

  const modalCard = new PIXI.Container();
  const modalBox = new PIXI.Graphics()
    .roundRect(-176, -104, 352, 208, 16)
    .fill({ color: 0x0b1224, alpha: 0.94 })
    .stroke({ width: 1.5, color: 0x38bdf8, alpha: 0.65 });

  const modalTitle = new PIXI.BitmapText({
    text: 'PAUSED',
    style: { fontFamily: 'monospace', fontSize: 26, fill: 0xf8fafc },
  });
  modalTitle.anchor.set(0.5);
  modalTitle.position.set(0, -56);

  const modalDetail = new PIXI.BitmapText({
    text: 'SCORE 0  |  WAVE 1',
    style: { fontFamily: 'monospace', fontSize: 14, fill: 0x94a3b8 },
  });
  modalDetail.anchor.set(0.5);
  modalDetail.position.set(0, -14);

  const modalPrimaryBtn = createHudButton('RESUME', 148, 38, 0x38bdf8, () => {
    if (lastPhase === 'Paused') {
      callbacks.onTogglePause();
    } else {
      callbacks.onRestart();
    }
  });
  modalPrimaryBtn.container.position.set(-74, 34);

  modalCard.addChild(modalBox, modalTitle, modalDetail, modalPrimaryBtn.container);
  overlay.addChild(modalBackdrop, modalCard);
  root.addChild(overlay);

  let lastPhase: HudViewModel['phase'] = 'Playing';
  let lastHp = -1;

  const layout = (width: number, height: number): void => {
    leftPanel.position.set(16, 16);
    rightPanel.position.set(Math.max(16, width - 230), 16);
    controlsBar.position.set(width * 0.5, Math.max(40, height - 28));

    modalBackdrop.clear().rect(0, 0, width, height).fill({ color: 0x040712, alpha: 0.52 });
    modalBackdrop.hitArea = new PIXI.Rectangle(0, 0, width, height);
    modalCard.position.set(width * 0.5, height * 0.5);
  };

  const update = (model: HudViewModel, fps: number): void => {
    lastPhase = model.phase;

    scoreText.text = `SCORE ${model.score}   BEST ${model.highScore}`;
    const comboDisplay = model.combo > 0 ? `x${model.combo + 1}` : 'x1';
    waveText.text = `WAVE ${model.wave}   KILLS ${model.waveKills}/${model.waveTargetKills}   ${comboDisplay}`;
    statusText.text = `${backend.toUpperCase()} | ${Math.round(fps)} FPS`;

    if (model.hp !== lastHp) {
      lastHp = model.hp;
      for (let i = 0; i < hpPips.length; i++) {
        const active = i < model.hp;
        const pip = hpPips[i]!;
        pip.alpha = active ? 1 : 0.22;
        pip.tint = model.hp <= 1 && active ? 0xf43f5e : 0x38bdf8;
      }
    }

    pulseFill.scale.x = Math.max(0.001, Math.min(1, model.pulseRatio));
    pulseFill.tint = model.pulseRatio >= 0.999 ? 0x38bdf8 : 0x64748b;

    pauseButton.setLabel(model.phase === 'Paused' ? 'RESUME [P]' : 'PAUSE [P]');

    if (model.phase === 'Paused') {
      overlay.visible = true;
      modalTitle.text = 'PAUSED';
      modalDetail.text = `SCORE ${model.score}  |  WAVE ${model.wave}  |  SHARDS ${model.shardsCollected}`;
      modalPrimaryBtn.setLabel('RESUME [P]');
    } else if (model.phase === 'GameOver') {
      overlay.visible = true;
      modalTitle.text = 'ORBIT LOST';
      modalDetail.text = `SCORE ${model.score}  |  WAVE ${model.wave}  |  BEST ${model.highScore}`;
      modalPrimaryBtn.setLabel('PLAY AGAIN [R]');
    } else {
      overlay.visible = false;
    }
  };

  const dispose = (): void => {
    root.removeFromParent();
    if (!root.destroyed) {
      root.destroy({ children: true });
    }
  };

  return {
    update,
    layout,
    dispose,
  };
}
