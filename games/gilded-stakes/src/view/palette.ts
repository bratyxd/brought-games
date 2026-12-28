import { PIXI } from 'brought/render';

export const PALETTE = {
  // Bezel & Felt
  bgDeep: 0x0b1f17,
  woodDark: 0x26150e,
  woodLight: 0x3f2417,
  feltCenter: 0x155d43,
  feltBase: 0x0f4934,
  feltEdge: 0x0a3425,
  feltRecess: 0x082a1e,

  // Burnished Brass & Gold
  brassDark: 0x7c5c22,
  brass: 0xc89b3c,
  brassBright: 0xf2d179,
  goldFill: 0xe6b84c,
  goldLocked: 0xb78222,
  goldText: 0xfae19c,

  // Ivory & Text
  ivory: 0xf6edd9,
  ivoryMid: 0xe5d7ba,
  ivoryMuted: 0x9aa89f,
  inkDark: 0x18130d,
  textMuted: 0x9eb8ad,

  // Faction & Lane Accents
  playerGold: 0xe6b84c,
  aiCrimson: 0xd9534f,
  aiCrimsonBright: 0xf17c75,
  wardTeal: 0x4fd1c5,
  wardTealDark: 0x1d5f5b,
  raidCrimson: 0xe55b5b,
  raidCrimsonDark: 0x622222,

  // Risk Colors
  riskLow: 0x2ca57d,
  riskMid: 0xd69e2e,
  riskHigh: 0xdd6b20,
  riskCrit: 0xc53030,

  // Panel Surfaces
  panelBg: 0x0f221b,
  panelBgAlt: 0x132b22,
  panelDisabled: 0x10231c,
  modalScrim: 0x040d0a,
} as const;

export const FONT_DISPLAY = 'ParlourDisplay';
export const FONT_MONO = 'ParlourMono';

const PIP_LAYOUTS: Readonly<Record<number, readonly (readonly [number, number])[]>> = {
  1: [[0.5, 0.5]],
  2: [
    [0.27, 0.27],
    [0.73, 0.73],
  ],
  3: [
    [0.27, 0.27],
    [0.5, 0.5],
    [0.73, 0.73],
  ],
  4: [
    [0.27, 0.27],
    [0.73, 0.27],
    [0.27, 0.73],
    [0.73, 0.73],
  ],
  5: [
    [0.27, 0.27],
    [0.73, 0.27],
    [0.5, 0.5],
    [0.27, 0.73],
    [0.73, 0.73],
  ],
  6: [
    [0.27, 0.24],
    [0.73, 0.24],
    [0.27, 0.5],
    [0.73, 0.5],
    [0.27, 0.76],
    [0.73, 0.76],
  ],
};

export interface ProceduralTextures {
  readonly dieActive: Readonly<Record<number, PIXI.Texture>>;
  readonly dieMuted: Readonly<Record<number, PIXI.Texture>>;
  readonly miniDie: Readonly<Record<number, PIXI.Texture>>;
  readonly coinActive: PIXI.Texture;
  readonly coinSpent: PIXI.Texture;
  readonly sparkDot: PIXI.Texture;
  dispose(): void;
}

let fontsInstalled = false;

export function installParlourFonts(): void {
  if (fontsInstalled) return;
  const resolution = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

  PIXI.BitmapFont.install({
    name: FONT_DISPLAY,
    chars: PIXI.BitmapFontManager.ASCII,
    resolution,
    padding: 6,
    dynamicFill: true,
    style: {
      fontFamily: 'Georgia, "Times New Roman", serif',
      fontSize: 28,
      fontWeight: 'bold',
      fill: 0xffffff,
    },
  });

  PIXI.BitmapFont.install({
    name: FONT_MONO,
    chars: PIXI.BitmapFontManager.ASCII,
    resolution,
    padding: 6,
    dynamicFill: true,
    style: {
      fontFamily: 'Consolas, "Courier New", monospace',
      fontSize: 22,
      fontWeight: 'bold',
      fill: 0xffffff,
    },
  });

  fontsInstalled = true;
}

function drawDieGraphic(
  face: number,
  size: number,
  muted: boolean,
  mini: boolean,
): PIXI.Graphics {
  const g = new PIXI.Graphics();
  const radius = mini ? 5 : 12;
  const inset = mini ? 1 : 3;

  // Drop depth bevel
  g.roundRect(0, 0, size, size, radius).fill(muted ? 0x26322d : 0xbca987);

  // Main face
  g.roundRect(inset, inset * 0.6, size - inset * 2, size - inset * 2, Math.max(3, radius - 2))
    .fill(muted ? 0x3b4a44 : PALETTE.ivory)
    .stroke({
      width: mini ? 1.2 : 2,
      color: muted ? 0x52655d : 0xdccbb0,
    });

  // Subtle upper sheen
  if (!muted && !mini) {
    g.roundRect(inset + 3, inset + 2, size - inset * 2 - 6, 12, 5).fill({
      color: 0xffffff,
      alpha: 0.45,
    });
  }

  // Pips
  const pips = PIP_LAYOUTS[face] ?? PIP_LAYOUTS[1]!;
  const pipRadius = mini ? (face === 1 ? 3.2 : 2.1) : face === 1 ? 7.2 : 5.4;
  const pipColor = muted
    ? 0x70837b
    : face === 1 || face === 6
      ? 0x8f221e
      : PALETTE.inkDark;

  for (let i = 0; i < pips.length; i++) {
    const [nx, ny] = pips[i]!;
    const px = nx * size;
    const py = ny * size;
    g.circle(px, py, pipRadius).fill(pipColor);
    if (!muted && !mini) {
      g.circle(px - pipRadius * 0.25, py - pipRadius * 0.25, pipRadius * 0.28).fill({
        color: 0xffffff,
        alpha: 0.28,
      });
    }
  }

  // Cross-out diagonal bar on muted/claimed dice
  if (muted && !mini) {
    g.moveTo(12, 12)
      .lineTo(size - 12, size - 12)
      .stroke({ width: 3.5, color: 0xb93c3c, alpha: 0.8 });
    g.moveTo(size - 12, 12)
      .lineTo(12, size - 12)
      .stroke({ width: 3.5, color: 0xb93c3c, alpha: 0.8 });
  }

  return g;
}

function drawCoinGraphic(size: number, active: boolean): PIXI.Graphics {
  const g = new PIXI.Graphics();
  const r = size * 0.5 - 2;
  const cx = size * 0.5;
  const cy = size * 0.5;

  g.circle(cx, cy, r).fill(active ? PALETTE.brass : 0x2a3933);
  g.circle(cx, cy, r - 2.5)
    .fill(active ? PALETTE.brassBright : 0x1c2823)
    .stroke({ width: 1.5, color: active ? PALETTE.brassDark : 0x3b4d46 });

  if (active) {
    // 4-point star emblem inside coin
    const s = r * 0.48;
    const inner = r * 0.18;
    g.poly([
      cx,
      cy - s,
      cx + inner,
      cy - inner,
      cx + s,
      cy,
      cx + inner,
      cy + inner,
      cx,
      cy + s,
      cx - inner,
      cy + inner,
      cx - s,
      cy,
      cx - inner,
      cy - inner,
    ]).fill(PALETTE.brassDark);
  } else {
    g.circle(cx, cy, r * 0.3).stroke({ width: 1.5, color: 0x3a4a43 });
  }

  return g;
}

function drawSparkDot(size: number): PIXI.Graphics {
  const g = new PIXI.Graphics();
  const c = size * 0.5;
  g.circle(c, c, c - 1).fill({ color: 0xffffff, alpha: 0.95 });
  g.circle(c, c, c * 0.55).fill(0xffffff);
  return g;
}

export function createProceduralTextures(renderer: PIXI.Renderer): ProceduralTextures {
  const resolution = 2;
  const owned: PIXI.Texture[] = [];

  const bake = (g: PIXI.Graphics, width: number, height: number): PIXI.Texture => {
    const tex = renderer.generateTexture({
      target: g,
      frame: new PIXI.Rectangle(0, 0, width, height),
      resolution,
    });
    g.destroy();
    owned.push(tex);
    return tex;
  };

  const dieActive: Record<number, PIXI.Texture> = {};
  const dieMuted: Record<number, PIXI.Texture> = {};
  const miniDie: Record<number, PIXI.Texture> = {};

  for (let face = 1; face <= 6; face++) {
    dieActive[face] = bake(drawDieGraphic(face, 68, false, false), 68, 68);
    dieMuted[face] = bake(drawDieGraphic(face, 68, true, false), 68, 68);
    miniDie[face] = bake(drawDieGraphic(face, 24, false, true), 24, 24);
  }

  const coinActive = bake(drawCoinGraphic(28, true), 28, 28);
  const coinSpent = bake(drawCoinGraphic(28, false), 28, 28);
  const sparkDot = bake(drawSparkDot(12), 12, 12);

  return {
    dieActive,
    dieMuted,
    miniDie,
    coinActive,
    coinSpent,
    sparkDot,
    dispose() {
      for (let i = 0; i < owned.length; i++) {
        owned[i]!.destroy(true);
      }
      owned.length = 0;
    },
  };
}
