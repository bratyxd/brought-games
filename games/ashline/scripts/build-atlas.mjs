#!/usr/bin/env node
/**
 * Zero-dependency sprite atlas generator for Ashline.
 * Generates:
 *   - public/art/ashline-atlas.png  (RGBA8888 PNG via built-in node:zlib)
 *   - public/art/ashline-atlas.json (PixiJS v8 Spritesheet JSON)
 *   - src/view/atlas-manifest.ts    (ATLAS_FRAMES const + AtlasFrameName type)
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_ROOT = path.resolve(__dirname, '..');
const OUT_PNG = path.join(GAME_ROOT, 'public', 'art', 'ashline-atlas.png');
const OUT_JSON = path.join(GAME_ROOT, 'public', 'art', 'ashline-atlas.json');
const OUT_MANIFEST = path.join(GAME_ROOT, 'src', 'view', 'atlas-manifest.ts');

// ============================================================================
// Pure-Node PNG Encoder (RGBA8888, zlib deflate, CRC32)
// ============================================================================

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    const srcStart = y * stride;
    raw.set(rgba.subarray(srcStart, srcStart + stride), y * (stride + 1) + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ============================================================================
// Color & Deterministic PRNG Helpers
// ============================================================================

function hex(str, alpha = 255) {
  const clean = str.startsWith('#') ? str.slice(1) : str;
  const n = Number.parseInt(clean, 16);
  if (clean.length === 8) {
    return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  }
  return [(n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff, alpha];
}

function lerpColor(a, b, t) {
  const k = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
    Math.round(a[3] + (b[3] - a[3]) * k),
  ];
}

function withAlpha(col, a) {
  return [col[0], col[1], col[2], Math.max(0, Math.min(255, Math.round(a)))];
}

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// Cohesive Palette ("Scorched Iron, Molten Brass & Ash Wastes")
// ============================================================================

const P = {
  ink: hex('#151419'),
  seam: hex('#1D2026'),
  hull: hex('#3A3F47'),
  hullDark: hex('#282C33'),
  hullBevel: hex('#5A636E'),
  hullLight: hex('#7A8594'),
  brass: hex('#C9953B'),
  brassLight: hex('#E6BE68'),
  brassDark: hex('#875E1E'),
  copper: hex('#B87333'),
  copperLight: hex('#DF9A57'),
  copperDark: hex('#7A4519'),

  // Car interior decks
  deckCab: hex('#2A3038'),
  deckCabAlt: hex('#333B46'),
  deckBoiler: hex('#2E2726'),
  deckBoilerAlt: hex('#3B312F'),
  deckGuns: hex('#2C332F'),
  deckGunsAlt: hex('#37403B'),
  deckCargo: hex('#383028'),
  deckCargoAlt: hex('#463C32'),
  windshield: hex('#8ED8E8'),
  windshieldLight: hex('#D8F7FE'),
  windshieldDark: hex('#3A6D7C'),

  gangway: hex('#4B4F57'),
  gangwayLight: hex('#69707B'),
  hazardYellow: hex('#E5A93B'),
  brightYellow: hex('#FACC15'),
  sparkYellow: hex('#FDE047'),

  // Fire & heat
  fireRed: hex('#FF2E2E'),
  fireOrange: hex('#FF4500'),
  fireMid: hex('#FF6A1A'),
  fireAmber: hex('#FFA500'),
  fireGold: hex('#FFD166'),
  fireCore: hex('#FFF3B0'),

  // Ash Wastes exterior
  ash: hex('#3E3835'),
  dune: hex('#554C46'),
  duneLight: hex('#6A5F57'),
  ashShadow: hex('#262220'),
  mesa: hex('#2C2726'),
  mesaLit: hex('#423936'),
  mesaDark: hex('#1D1918'),
  ballastDark: hex('#2F2B2E'),
  ballastLight: hex('#453F43'),
  sleeper: hex('#4A372B'),
  sleeperLight: hex('#614839'),
  sleeperDark: hex('#33251D'),
  railBright: hex('#A8B0B8'),
  railSpecular: hex('#DCE2E8'),
  railDark: hex('#565D66'),
  chevron: hex('#E6A835'),

  // Crew
  condBase: hex('#F5E6B8'),
  condTrim: hex('#F2B705'),
  condDark: hex('#B5891C'),
  stokerBase: hex('#FF6B2B'),
  stokerLight: hex('#FFD080'),
  stokerDark: hex('#A83A10'),
  gunnerBase: hex('#38BDF8'),
  gunnerLight: hex('#BAE6FD'),
  gunnerDark: hex('#0369A1'),
  fixerBase: hex('#2DD4BF'),
  fixerLight: hex('#A7F3D0'),
  fixerDark: hex('#0F766E'),

  // Semantic threats / loot
  dangerRed: hex('#FF3B30'),
  raiderRed: hex('#B91C1C'),
  raiderDark: hex('#7F1D1D'),
  raiderLight: hex('#EF4444'),
  salvageAmber: hex('#F59E0B'),
  salvageCyan: hex('#38BDF8'),
  downedRose: hex('#F43F5E'),
  white: hex('#FFFFFF'),
  offWhite: hex('#EDE9E2'),
  steamGray: hex('#C9C2B8'),
  slateDark: hex('#1E2229'),
  slateMid: hex('#4B525E'),
  slateLight: hex('#8B95A5'),
  wood: hex('#7C4E29'),
  woodDark: hex('#4F3017'),
  woodLight: hex('#A86E3E'),
};

// ============================================================================
// Rasterizer Surface (Canvas)
// ============================================================================

class Surface {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  getPx(x, y) {
    if (!this.inBounds(x, y)) return [0, 0, 0, 0];
    const i = (y * this.w + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }

  setPx(x, y, col) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!this.inBounds(ix, iy)) return;
    const i = (iy * this.w + ix) * 4;
    this.data[i] = col[0];
    this.data[i + 1] = col[1];
    this.data[i + 2] = col[2];
    this.data[i + 3] = col[3];
  }

  blendPx(x, y, col) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!this.inBounds(ix, iy)) return;
    const sa = col[3] / 255;
    if (sa <= 0) return;
    const i = (iy * this.w + ix) * 4;
    if (sa >= 0.999) {
      this.data[i] = col[0];
      this.data[i + 1] = col[1];
      this.data[i + 2] = col[2];
      this.data[i + 3] = 255;
      return;
    }
    const da = this.data[i + 3] / 255;
    const outA = sa + da * (1 - sa);
    if (outA <= 0) return;
    this.data[i] = Math.round((col[0] * sa + this.data[i] * da * (1 - sa)) / outA);
    this.data[i + 1] = Math.round((col[1] * sa + this.data[i + 1] * da * (1 - sa)) / outA);
    this.data[i + 2] = Math.round((col[2] * sa + this.data[i + 2] * da * (1 - sa)) / outA);
    this.data[i + 3] = Math.round(outA * 255);
  }

  clearRect(x, y, w, h) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.ceil(x + w));
    const y1 = Math.min(this.h, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const i = (py * this.w + px) * 4;
        this.data[i] = 0;
        this.data[i + 1] = 0;
        this.data[i + 2] = 0;
        this.data[i + 3] = 0;
      }
    }
  }

  fillRect(x, y, w, h, col) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.ceil(x + w));
    const y1 = Math.min(this.h, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.blendPx(px, py, col);
      }
    }
  }

  fillGradRectV(x, y, w, h, topCol, botCol) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.ceil(x + w));
    const y1 = Math.min(this.h, Math.ceil(y + h));
    const span = Math.max(1, h - 1);
    for (let py = y0; py < y1; py++) {
      const c = lerpColor(topCol, botCol, (py - y) / span);
      for (let px = x0; px < x1; px++) {
        this.blendPx(px, py, c);
      }
    }
  }

  strokeRect(x, y, w, h, col, thickness = 1) {
    this.fillRect(x, y, w, thickness, col);
    this.fillRect(x, y + h - thickness, w, thickness, col);
    this.fillRect(x, y, thickness, h, col);
    this.fillRect(x + w - thickness, y, thickness, h, col);
  }

  fillRoundedRect(x, y, w, h, r, col) {
    const rad = Math.min(r, w / 2, h / 2);
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.ceil(x + w));
    const y1 = Math.min(this.h, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const cx = px + 0.5;
        const cy = py + 0.5;
        const rx = Math.max(x + rad, Math.min(x + w - rad, cx));
        const ry = Math.max(y + rad, Math.min(y + h - rad, cy));
        const d = Math.hypot(cx - rx, cy - ry);
        if (d <= rad + 0.25) {
          this.blendPx(px, py, col);
        }
      }
    }
  }

  fillCircle(cx, cy, r, col) {
    this.fillEllipse(cx, cy, r, r, col);
  }

  fillEllipse(cx, cy, rx, ry, col) {
    if (rx <= 0 || ry <= 0) return;
    const x0 = Math.max(0, Math.floor(cx - rx - 1));
    const y0 = Math.max(0, Math.floor(cy - ry - 1));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rx + 1));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + ry + 1));
    for (let py = y0; py <= y1; py++) {
      const dy = (py + 0.5 - cy) / ry;
      for (let px = x0; px <= x1; px++) {
        const dx = (px + 0.5 - cx) / rx;
        const d2 = dx * dx + dy * dy;
        if (d2 <= 1.0) {
          this.blendPx(px, py, col);
        } else if (d2 <= 1.16) {
          const edge = Math.max(0, 1 - (Math.sqrt(d2) - 1) / 0.08);
          if (edge > 0.15) {
            this.blendPx(px, py, withAlpha(col, col[3] * edge));
          }
        }
      }
    }
  }

  strokeCircle(cx, cy, r, thickness, col) {
    const outer = r + thickness / 2;
    const inner = Math.max(0, r - thickness / 2);
    const x0 = Math.max(0, Math.floor(cx - outer - 1));
    const y0 = Math.max(0, Math.floor(cy - outer - 1));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + outer + 1));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + outer + 1));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy);
        if (d >= inner && d <= outer) {
          this.blendPx(px, py, col);
        }
      }
    }
  }

  fillRadialGlow(cx, cy, r, innerCol, outerAlpha = 0, power = 1.6) {
    const x0 = Math.max(0, Math.floor(cx - r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + r));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + r));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy) / r;
        if (d < 1) {
          const t = Math.pow(1 - d, power);
          const a = outerAlpha + (innerCol[3] - outerAlpha) * t;
          this.blendPx(px, py, withAlpha(innerCol, a));
        }
      }
    }
  }

  drawThickLine(x0, y0, x1, y1, width, col) {
    const half = width / 2;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - half - 1));
    const maxX = Math.min(this.w - 1, Math.ceil(Math.max(x0, x1) + half + 1));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - half - 1));
    const maxY = Math.min(this.h - 1, Math.ceil(Math.max(y0, y1) + half + 1));
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy;
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        const cy = py + 0.5;
        let t = 0;
        if (len2 > 0.0001) {
          t = Math.max(0, Math.min(1, ((cx - x0) * dx + (cy - y0) * dy) / len2));
        }
        const projX = x0 + t * dx;
        const projY = y0 + t * dy;
        const dist = Math.hypot(cx - projX, cy - projY);
        if (dist <= half) {
          this.blendPx(px, py, col);
        } else if (dist <= half + 0.6) {
          const alpha = (1 - (dist - half) / 0.6) * col[3];
          this.blendPx(px, py, withAlpha(col, alpha));
        }
      }
    }
  }

  fillPoly(points, col) {
    if (points.length < 3) return;
    let minY = this.h;
    let maxY = 0;
    for (const [, y] of points) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const yStart = Math.max(0, Math.floor(minY));
    const yEnd = Math.min(this.h - 1, Math.ceil(maxY));
    for (let py = yStart; py <= yEnd; py++) {
      const scanY = py + 0.5;
      const nodes = [];
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        if ((yi < scanY && yj >= scanY) || (yj < scanY && yi >= scanY)) {
          nodes.push(xi + ((scanY - yi) / (yj - yi)) * (xj - xi));
        }
      }
      nodes.sort((a, b) => a - b);
      for (let k = 0; k < nodes.length - 1; k += 2) {
        const x0 = Math.max(0, Math.floor(nodes[k]));
        const x1 = Math.min(this.w - 1, Math.ceil(nodes[k + 1]) - 1);
        for (let px = x0; px <= x1; px++) {
          this.blendPx(px, py, col);
        }
      }
    }
  }

  addOutline(outlineCol = P.ink, alphaThreshold = 90) {
    const copy = new Uint8ClampedArray(this.data);
    const dirs = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const idx = (y * this.w + x) * 4;
        if (copy[idx + 3] >= alphaThreshold) continue;
        let touchesOpaque = false;
        for (const [dx, dy] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < this.w && ny < this.h) {
            if (copy[(ny * this.w + nx) * 4 + 3] >= alphaThreshold) {
              touchesOpaque = true;
              break;
            }
          }
        }
        if (touchesOpaque) {
          this.blendPx(x, y, outlineCol);
        }
      }
    }
  }

  drawRivet(x, y, col = P.hullLight) {
    this.blendPx(x, y, col);
    this.blendPx(x + 1, y + 1, P.seam);
  }

  blitFrom(src, dstX, dstY) {
    for (let y = 0; y < src.h; y++) {
      for (let x = 0; x < src.w; x++) {
        const i = (y * src.w + x) * 4;
        const a = src.data[i + 3];
        if (a === 0) continue;
        const tx = dstX + x;
        const ty = dstY + y;
        if (!this.inBounds(tx, ty)) continue;
        const di = (ty * this.w + tx) * 4;
        this.data[di] = src.data[i];
        this.data[di + 1] = src.data[i + 1];
        this.data[di + 2] = src.data[i + 2];
        this.data[di + 3] = a;
      }
    }
  }

  compositeFrom(src, dstX, dstY) {
    for (let y = 0; y < src.h; y++) {
      for (let x = 0; x < src.w; x++) {
        const i = (y * src.w + x) * 4;
        const a = src.data[i + 3];
        if (a === 0) continue;
        this.blendPx(dstX + x, dstY + y, [src.data[i], src.data[i + 1], src.data[i + 2], a]);
      }
    }
  }
}

// ============================================================================
// Shared Helpers for Train Cars & Crew
// ============================================================================

function drawCarShell(s, { leftDoor, rightDoor, deckColor, deckAlt, cabProow = false }) {
  const w = s.w; // 140
  const h = s.h; // 76
  const wallT = 13; // interior y = 13..62 (50px = ±25 from y=38)
  const doorTop = 27; // 38 - 11
  const doorBot = 49; // 38 + 11

  // Outer hull plate
  if (cabProow) {
    // Angled armored locomotive cab prow on right side
    s.fillPoly(
      [
        [1, 1],
        [w - 22, 1],
        [w - 2, 14],
        [w - 2, h - 15],
        [w - 22, h - 2],
        [1, h - 2],
      ],
      P.hull,
    );
    // Top-left bevel highlight
    s.fillRect(2, 2, w - 24, 3, P.hullBevel);
    s.fillRect(2, h - 5, w - 24, 3, P.hullDark);
  } else {
    s.fillRect(1, 1, w - 2, h - 2, P.hull);
    // Top bevel highlight & bottom shadow bevel
    s.fillRect(2, 2, w - 4, 3, P.hullBevel);
    s.fillRect(2, 5, w - 4, 1, P.hullLight);
    s.fillRect(2, h - 5, w - 4, 3, P.hullDark);
  }

  // Interior floor cutout
  const floorLeft = 11;
  const floorRight = cabProow ? w - 24 : w - 11;
  s.fillRect(floorLeft, wallT, floorRight - floorLeft, h - wallT * 2, deckColor);

  // Subtle recessed interior wall drop shadow (top + left light source)
  s.fillRect(floorLeft, wallT, floorRight - floorLeft, 3, withAlpha(P.ink, 95));
  s.fillRect(floorLeft, h - wallT - 2, floorRight - floorLeft, 2, withAlpha(P.hullBevel, 45));

  // Brass bulkhead corners & structural panel seams on top/bottom armor walls
  for (const bx of [4, 46, 92, cabProow ? w - 30 : w - 10]) {
    s.fillRect(bx, 2, 6, wallT - 3, P.brassDark);
    s.fillRect(bx + 1, 3, 4, wallT - 5, P.brass);
    s.fillRect(bx, h - wallT + 1, 6, wallT - 3, P.brassDark);
    s.fillRect(bx + 1, h - wallT + 2, 4, wallT - 5, P.brass);
  }

  // Steel rivets along top & bottom armor rails
  for (let rx = 14; rx <= (cabProow ? w - 34 : w - 16); rx += 12) {
    s.drawRivet(rx, 6, P.hullLight);
    s.drawRivet(rx, h - 8, P.hullLight);
  }

  // Inner bulkhead rim framing
  s.strokeRect(floorLeft - 1, wallT - 1, floorRight - floorLeft + 2, h - wallT * 2 + 2, P.seam, 1);

  // Outer silhouette ink border
  if (!cabProow) {
    s.strokeRect(0, 0, w, h, P.ink, 2);
  } else {
    s.drawThickLine(1, 1, w - 22, 1, 2, P.ink);
    s.drawThickLine(w - 22, 1, w - 2, 14, 2, P.ink);
    s.drawThickLine(w - 2, 14, w - 2, h - 15, 2, P.ink);
    s.drawThickLine(w - 2, h - 15, w - 22, h - 2, 2, P.ink);
    s.drawThickLine(w - 22, h - 2, 1, h - 2, 2, P.ink);
    s.drawThickLine(1, h - 2, 1, 1, 2, P.ink);
  }

  // Doorway openings at gangway ends (y = 27..48)
  const drawDoorway = (xStart) => {
    // Open steel threshold deck
    s.fillRect(xStart, doorTop, 12, doorBot - doorTop, deckAlt);
    // Hazard stripes along doorway threshold
    for (let sy = doorTop; sy < doorBot; sy += 4) {
      s.fillRect(xStart + 1, sy, 3, 2, P.hazardYellow);
      s.fillRect(xStart + 8, sy, 3, 2, P.hazardYellow);
    }
    // Reinforced brass door jambs top & bottom
    s.fillRect(xStart, doorTop - 3, 12, 3, P.brass);
    s.fillRect(xStart, doorTop - 1, 12, 1, P.ink);
    s.fillRect(xStart, doorBot, 12, 3, P.brass);
    s.fillRect(xStart, doorBot, 12, 1, P.ink);
  };

  if (leftDoor) drawDoorway(0);
  if (rightDoor) drawDoorway(w - 12);

  return { floorLeft, floorRight, wallT, floorBot: h - wallT };
}

function drawCrewSprite(rolePalette, pose) {
  const s = new Surface(28, 28);
  const { base, light, dark, role } = rolePalette;
  const cx = 14;
  const cy = 14;

  if (pose === 'downed') {
    // Sprawled sideways torso & limbs (outlined cleanly first, rose halo added softly behind)
    s.fillEllipse(cx - 2, cy + 2, 7.5, 4.5, dark);
    s.fillEllipse(cx - 2, cy + 1, 6.5, 3.8, base);
    // Sprawled legs & boots to left
    s.drawThickLine(cx - 8, cy + 1, cx - 11, cy + 5, 3, P.seam);
    s.drawThickLine(cx - 7, cy + 4, cx - 10, cy + 7, 3, P.hullDark);
    // Sprawled arm
    s.drawThickLine(cx + 1, cy + 4, cx + 6, cy + 8, 2.8, base);
    // Head/helmet tilted right
    s.fillCircle(cx + 5, cy - 1, 4.5, P.ink);
    s.fillCircle(cx + 5, cy - 1, 3.6, role === 'conductor' ? P.hullDark : dark);
    s.fillCircle(cx + 4.5, cy - 1.5, 2.2, light);
    // Bright white/rose distress cross
    s.fillRect(cx - 1, cy - 10, 2, 6, P.white);
    s.fillRect(cx - 3, cy - 8, 6, 2, P.white);
    s.addOutline(P.ink, 110);

    // Layer soft rose warning halo BEHIND the outlined downed sprite
    const out = new Surface(28, 28);
    out.fillRadialGlow(cx, cy, 13.5, withAlpha(P.downedRose, 145), 0, 1.35);
    out.strokeCircle(cx, cy, 11.8, 1.8, P.downedRose);
    out.compositeFrom(s, 0, 0);
    return out;
  }

  // Stride / Arm offsets by pose (facing +X right by default)
  const stride = pose === 'walk_0' ? 3.8 : pose === 'walk_1' ? -3.8 : 0;
  const isWork = pose === 'work';

  // Exaggerated boots peeking from under coat/shoulders for crisp walk_0 vs walk_1 distinction
  if (!isWork) {
    s.fillEllipse(cx + stride + 1.0, cy - 6.8, 3.8, 2.3, P.hullDark);
    s.fillEllipse(cx + stride + 1.5, cy - 6.8, 2.4, 1.5, P.slateMid);
    s.fillEllipse(cx - stride + 1.0, cy + 6.8, 3.8, 2.3, P.hullDark);
    s.fillEllipse(cx - stride + 1.5, cy + 6.8, 2.4, 1.5, P.slateMid);
  } else {
    // Braced stance boots
    s.fillEllipse(cx - 3.5, cy - 5.5, 3.0, 2.2, P.hullDark);
    s.fillEllipse(cx - 3.5, cy + 5.5, 3.0, 2.2, P.hullDark);
  }

  // Arms
  if (isWork) {
    // Both forearms thrust decisively forward gripping station controls / tools
    s.drawThickLine(cx + 0.5, cy - 6.2, cx + 10.2, cy - 3.4, 4.0, dark);
    s.drawThickLine(cx + 0.5, cy - 6.2, cx + 10.2, cy - 3.4, 2.5, base);
    s.drawThickLine(cx + 0.5, cy + 6.2, cx + 10.2, cy + 3.4, 4.0, dark);
    s.drawThickLine(cx + 0.5, cy + 6.2, cx + 10.2, cy + 3.4, 2.5, base);
    // High-contrast gloved hands + work grip highlight forward
    s.fillCircle(cx + 10.8, cy - 3.2, 2.4, light);
    s.fillCircle(cx + 10.8, cy + 3.2, 2.4, light);
    s.fillRect(cx + 10.0, cy - 2.0, 2.0, 4.0, P.white);
  } else {
    // Strong opposite-arm swing for unmistakable walk_0 vs walk_1 silhouette
    const leftHandX = cx + 3.0 - stride * 1.15;
    const rightHandX = cx + 3.0 + stride * 1.15;
    s.drawThickLine(cx - 1, cy - 7.0, leftHandX, cy - 7.8, 3.6, dark);
    s.drawThickLine(cx - 1, cy - 7.0, leftHandX, cy - 7.8, 2.2, base);
    s.drawThickLine(cx - 1, cy + 7.0, rightHandX, cy + 7.8, 3.6, dark);
    s.drawThickLine(cx - 1, cy + 7.0, rightHandX, cy + 7.8, 2.2, base);
    s.fillCircle(leftHandX + 0.6, cy - 7.8, 2.0, light);
    s.fillCircle(rightHandX + 0.6, cy + 7.8, 2.0, light);
  }

  // Torso / Shoulders — distinct silhouette per role
  const leanX = isWork ? 1.2 : 0;
  if (role === 'conductor') {
    // Tailored Ivory-Gold Officer Coat + crisp bright gold epaulettes
    s.fillEllipse(cx - 1 + leanX, cy, 6.8, 8.8, dark);
    s.fillEllipse(cx - 0.5 + leanX, cy - 0.2, 6.0, 8.0, base);
    // Bright white collar lapels for unmistakable player readability
    s.drawThickLine(cx + 1 + leanX, cy - 5, cx + 5 + leanX, cy - 1.5, 1.8, P.white);
    s.drawThickLine(cx + 1 + leanX, cy + 5, cx + 5 + leanX, cy + 1.5, 1.8, P.white);
    // Gold shoulder epaulettes
    s.fillRoundedRect(cx - 4 + leanX, cy - 8.5, 6, 3.2, 1.2, light);
    s.fillRoundedRect(cx - 4 + leanX, cy + 5.3, 6, 3.2, 1.2, light);
    // Peaked Conductor Cap + brim + gleaming gold crown star
    s.fillCircle(cx + 0.5 + leanX, cy, 5.2, P.seam);
    s.fillEllipse(cx + 4.8 + leanX, cy, 2.7, 3.9, P.ink);
    s.fillCircle(cx + 0.2 + leanX, cy - 0.2, 4.3, P.hullDark);
    s.fillCircle(cx + 0.2 + leanX, cy - 0.3, 2.5, light);
    s.fillRect(cx - 0.5 + leanX, cy - 1, 1.5, 1.5, P.white);
  } else if (role === 'stoker') {
    // Broad husky Ember-Orange leather apron & heavy furnace shoulders
    s.fillEllipse(cx - 1 + leanX, cy, 7.6, 9.5, dark);
    s.fillEllipse(cx - 0.5 + leanX, cy, 6.8, 8.6, base);
    // Bright warm apron straps
    s.drawThickLine(cx - 3 + leanX, cy - 6, cx + 3 + leanX, cy - 4, 2.0, light);
    s.drawThickLine(cx - 3 + leanX, cy + 6, cx + 3 + leanX, cy + 4, 2.0, light);
    // Round heavy iron furnace helmet + glowing amber goggles
    s.fillCircle(cx + 0.5 + leanX, cy, 5.4, P.hullDark);
    s.fillCircle(cx + leanX, cy - 0.4, 4.4, P.hullBevel);
    s.fillCircle(cx + 4.2 + leanX, cy - 2.1, 1.9, P.ink);
    s.fillCircle(cx + 4.2 + leanX, cy + 2.1, 1.9, P.ink);
    s.fillCircle(cx + 4.4 + leanX, cy - 2.1, 1.3, P.fireGold);
    s.fillCircle(cx + 4.4 + leanX, cy + 2.1, 1.3, P.fireGold);
    s.fillPoly(
      [
        [cx - 0.5 + leanX, cy - 2.5],
        [cx + 1.8 + leanX, cy],
        [cx - 0.5 + leanX, cy + 2.5],
        [cx - 2.8 + leanX, cy],
      ],
      base,
    );
  } else if (role === 'gunner') {
    // Angular Cobalt-Cyan armored pauldrons & chest rig
    s.fillPoly(
      [
        [cx - 6 + leanX, cy - 9],
        [cx + 3 + leanX, cy - 8],
        [cx + 6 + leanX, cy],
        [cx + 3 + leanX, cy + 8],
        [cx - 6 + leanX, cy + 9],
        [cx - 8 + leanX, cy],
      ],
      dark,
    );
    s.fillPoly(
      [
        [cx - 5 + leanX, cy - 7.5],
        [cx + 2 + leanX, cy - 6.8],
        [cx + 5 + leanX, cy],
        [cx + 2 + leanX, cy + 6.8],
        [cx - 5 + leanX, cy + 7.5],
        [cx - 6.5 + leanX, cy],
      ],
      base,
    );
    s.fillRect(cx - 4 + leanX, cy - 7, 5, 2.2, light);
    s.fillRect(cx - 4 + leanX, cy + 5, 5, 2.2, light);
    // Angular triangular tactical visor helmet
    s.fillPoly(
      [
        [cx - 4.5 + leanX, cy - 4.5],
        [cx + 5.8 + leanX, cy],
        [cx - 4.5 + leanX, cy + 4.5],
        [cx - 6.0 + leanX, cy],
      ],
      P.slateDark,
    );
    s.drawThickLine(cx + 1.5 + leanX, cy - 3.2, cx + 5.0 + leanX, cy, 1.8, light);
    s.drawThickLine(cx + 1.5 + leanX, cy + 3.2, cx + 5.0 + leanX, cy, 1.8, light);
    s.fillCircle(cx - 1.5 + leanX, cy, 1.8, base);
  } else {
    // Fixer: Emerald-Teal utility vest, toolbelt pouches, brass helmet with bright '+' cross
    s.fillEllipse(cx - 1 + leanX, cy, 6.8, 8.6, dark);
    s.fillEllipse(cx - 0.5 + leanX, cy, 6.0, 7.8, base);
    s.fillRect(cx - 5 + leanX, cy - 8.5, 4, 2.5, P.brass);
    s.fillRect(cx - 5 + leanX, cy + 6, 4, 2.5, P.brass);
    s.drawThickLine(cx - 3 + leanX, cy - 5, cx + 2 + leanX, cy + 5, 1.8, light);
    s.drawThickLine(cx - 3 + leanX, cy + 5, cx + 2 + leanX, cy - 5, 1.8, light);
    s.fillCircle(cx + 0.5 + leanX, cy, 5.2, P.brassDark);
    s.fillCircle(cx + 0.3 + leanX, cy - 0.2, 4.4, dark);
    s.fillRect(cx - 0.7 + leanX, cy - 3.2, 2.2, 6.4, P.white);
    s.fillRect(cx - 2.8 + leanX, cy - 1.1, 6.4, 2.2, P.white);
  }

  s.addOutline(P.ink, 115);

  // Clean subtle shadow + (for player Conductor) soft crisp white highlight ring BEHIND body without black-blob outline
  const out = new Surface(28, 28);
  out.fillEllipse(cx - 0.5, cy + 1.5, 9.5, 8.5, withAlpha(P.ink, 95));
  if (role === 'conductor') {
    out.strokeCircle(cx, cy, 12.2, 1.4, withAlpha(P.white, 215));
  }
  out.compositeFrom(s, 0, 0);
  return out;
}

// ============================================================================
// All 64 Frame Builders (Exact Contract from PLAN.md Section 5)
// ============================================================================

function buildAllFrames() {
  const frames = [];
  const add = (name, surface, anchor = { x: 0.5, y: 0.5 }) => {
    frames.push({ name, surface, anchor });
  };

  // --- 1. car_cargo (140x76) ---
  {
    const s = new Surface(140, 76);
    const rng = mulberry32(101);
    const { floorLeft, floorRight, wallT, floorBot } = drawCarShell(s, {
      leftDoor: false,
      rightDoor: true,
      deckColor: P.deckCargo,
      deckAlt: P.deckCargoAlt,
    });
    // Wooden cargo planks & subtle timber grain
    for (let py = wallT + 5; py < floorBot; py += 6) {
      s.fillRect(floorLeft, py, floorRight - floorLeft, 1, P.sleeperDark);
      s.fillRect(floorLeft, py + 1, floorRight - floorLeft, 1, withAlpha(P.deckCargoAlt, 120));
    }
    for (let i = 0; i < 45; i++) {
      const gx = floorLeft + 2 + Math.floor(rng() * (floorRight - floorLeft - 6));
      const gy = wallT + 2 + Math.floor(rng() * (floorBot - wallT - 4));
      s.fillRect(gx, gy, 4 + Math.floor(rng() * 6), 1, withAlpha(P.sleeperLight, 45));
    }
    // Recessed floor tie-down tracks
    s.fillRect(floorLeft + 6, 37, floorRight - floorLeft - 12, 2, withAlpha(P.seam, 130));
    // Strapped supply crate accents tucked in corners (well clear of stations)
    s.fillRect(14, 51, 14, 10, P.woodDark);
    s.fillRect(15, 52, 12, 8, P.wood);
    s.fillRect(17, 52, 2, 8, P.brass);
    s.fillRect(23, 52, 2, 8, P.brass);
    // Solid reinforced rear bulkhead beams inside left wall
    s.fillRect(2, 16, 8, 44, P.hullDark);
    s.fillRect(4, 18, 4, 40, P.hullBevel);
    s.drawRivet(5, 22, P.brassLight);
    s.drawRivet(5, 38, P.brassLight);
    s.drawRivet(5, 52, P.brassLight);
    add('car_cargo', s);
  }

  // --- 2. car_weapons (140x76) ---
  {
    const s = new Surface(140, 76);
    const { floorLeft, floorRight, wallT, floorBot } = drawCarShell(s, {
      leftDoor: true,
      rightDoor: true,
      deckColor: P.deckGuns,
      deckAlt: P.deckGunsAlt,
    });
    // Diamond checkered steel tread plate
    for (let py = wallT + 2; py < floorBot - 2; py += 6) {
      for (let px = floorLeft + 2; px < floorRight - 2; px += 8) {
        const off = (py / 6) % 2 === 0 ? 0 : 4;
        s.fillRect(px + off, py, 3, 1, P.deckGunsAlt);
        s.fillRect(px + off + 1, py + 1, 1, 2, withAlpha(P.ink, 75));
      }
    }
    // Recessed brass turret & harpoon mounting ring markings on floor
    // Turret at local (-194, -11) => car px (40, 27); Harpoon at (-130, 11) => car px (104, 49)
    s.strokeCircle(40, 27, 17, 2, withAlpha(P.brassDark, 150));
    s.strokeCircle(104, 49, 15, 2, withAlpha(P.brassDark, 150));
    // Armored gunport embrasure cutouts along top & bottom hull plates
    for (const gx of [28, 92]) {
      s.fillRect(gx, 2, 24, 5, P.seam);
      s.fillRect(gx + 2, 3, 20, 3, P.hullDark);
      s.fillRect(gx, 69, 24, 5, P.seam);
      s.fillRect(gx + 2, 70, 20, 3, P.hullDark);
    }
    // Ammo feed floor conduit connecting gun stations
    s.drawThickLine(40, 38, 104, 38, 3, withAlpha(P.seam, 140));
    s.drawThickLine(40, 38, 104, 38, 1, withAlpha(P.brass, 110));
    add('car_weapons', s);
  }

  // --- 3. car_boiler (140x76) ---
  {
    const s = new Surface(140, 76);
    const { floorLeft, floorRight, wallT, floorBot } = drawCarShell(s, {
      leftDoor: true,
      rightDoor: true,
      deckColor: P.deckBoiler,
      deckAlt: P.deckBoilerAlt,
    });
    // Heat-resistant foundry deck grating slats
    for (let px = floorLeft + 4; px < floorRight - 4; px += 6) {
      s.fillRect(px, wallT + 4, 2, floorBot - wallT - 8, withAlpha(P.ink, 115));
      s.fillRect(px + 2, wallT + 4, 1, floorBot - wallT - 8, withAlpha(P.deckBoilerAlt, 140));
    }
    // Subtle warm ember glow beneath central grates near furnace (px 46, 28)
    s.fillRadialGlow(46, 28, 24, withAlpha(P.fireMid, 55), 0, 1.5);
    // Copper steam manifold pipes along upper & lower interior walls
    s.fillRect(floorLeft + 2, wallT + 1, floorRight - floorLeft - 4, 4, P.copperDark);
    s.fillRect(floorLeft + 2, wallT + 2, floorRight - floorLeft - 4, 2, P.copper);
    s.fillRect(floorLeft + 2, wallT + 2, floorRight - floorLeft - 4, 1, P.copperLight);
    s.fillRect(floorLeft + 2, floorBot - 5, floorRight - floorLeft - 4, 4, P.copperDark);
    s.fillRect(floorLeft + 2, floorBot - 4, floorRight - floorLeft - 4, 2, P.copper);
    // Brass pipe collar flanges
    for (const fx of [26, 60, 96, 116]) {
      s.fillRect(fx, wallT, 4, 6, P.brass);
      s.fillRect(fx, floorBot - 6, 4, 6, P.brass);
    }
    // Exhaust stack vents on upper & lower armored walls
    s.fillCircle(46, 7, 4, P.seam);
    s.strokeCircle(46, 7, 4, 1.5, P.copper);
    s.fillCircle(46, 69, 4, P.seam);
    s.strokeCircle(46, 69, 4, 1.5, P.copper);
    add('car_boiler', s);
  }

  // --- 4. car_cab (140x76) ---
  {
    const s = new Surface(140, 76);
    const { floorLeft, floorRight, wallT, floorBot } = drawCarShell(s, {
      leftDoor: true,
      rightDoor: false,
      deckColor: P.deckCab,
      deckAlt: P.deckCabAlt,
      cabProow: true,
    });
    // Recessed command deck plating & brass cable conduits
    s.fillRect(floorLeft + 6, wallT + 5, floorRight - floorLeft - 12, floorBot - wallT - 10, P.deckCabAlt);
    s.strokeRect(floorLeft + 6, wallT + 5, floorRight - floorLeft - 12, floorBot - wallT - 10, P.seam, 1);
    s.fillRect(floorLeft + 2, 36, floorRight - floorLeft - 6, 4, P.brassDark);
    s.fillRect(floorLeft + 2, 37, floorRight - floorLeft - 6, 2, P.brass);

    // Panoramic curved armored cyan locomotive windshield along right prow
    s.fillPoly(
      [
        [116, 13],
        [133, 20],
        [133, 56],
        [116, 63],
      ],
      P.windshieldDark,
    );
    s.fillPoly(
      [
        [118, 16],
        [131, 22],
        [131, 54],
        [118, 60],
      ],
      P.windshield,
    );
    // Specular glass highlight bands
    s.drawThickLine(120, 21, 129, 25, 2.2, P.windshieldLight);
    s.drawThickLine(120, 32, 129, 36, 1.6, withAlpha(P.white, 200));
    // Brass armored mullions dividing panoramic windshield into 3 panes
    s.fillRect(116, 28, 17, 2.5, P.brassDark);
    s.fillRect(116, 45, 17, 2.5, P.brassDark);
    s.drawThickLine(116, 13, 133, 20, 2, P.ink);
    s.drawThickLine(133, 20, 133, 56, 2, P.ink);
    s.drawThickLine(133, 56, 116, 63, 2, P.ink);
    // Front roof smokestack collar hint near cab brow
    s.fillCircle(104, 7, 4.5, P.brassDark);
    s.fillCircle(104, 7, 3, P.seam);
    s.fillCircle(104, 69, 4.5, P.brassDark);
    s.fillCircle(104, 69, 3, P.seam);
    add('car_cab', s);
  }

  // --- 5. train_nose (56x76) ---
  {
    const s = new Surface(56, 76);
    // Heavy Snowpiercer armored cowcatcher wedge pointing right (+X)
    s.fillPoly(
      [
        [1, 3],
        [24, 6],
        [53, 26],
        [54, 38],
        [53, 50],
        [24, 70],
        [1, 73],
      ],
      P.hull,
    );
    // Upper lit half & lower shaded half for dramatic 3D bevel
    s.fillPoly(
      [
        [2, 5],
        [24, 8],
        [52, 27],
        [52, 38],
        [2, 38],
      ],
      P.hullBevel,
    );
    s.fillPoly(
      [
        [2, 38],
        [52, 38],
        [52, 49],
        [24, 68],
        [2, 71],
      ],
      P.hullDark,
    );
    // Armored cowcatcher grate louver ribs
    for (let ry = 13; ry <= 63; ry += 6) {
      const maxX = Math.min(48, 52 - Math.abs(ry - 38) * 0.9);
      s.fillRect(14, ry, Math.max(4, maxX - 14), 2, P.seam);
      s.fillRect(14, ry - 1, Math.max(4, maxX - 14), 1, P.hullLight);
    }
    // Central heavy brass ram spine
    s.fillRect(2, 34, 51, 8, P.brassDark);
    s.fillRect(2, 35, 50, 5, P.brass);
    s.fillRect(2, 36, 48, 2, P.brassLight);
    // Mounting bulkhead plate on left edge
    s.fillRect(1, 4, 10, 68, P.hull);
    for (let y = 10; y <= 66; y += 11) s.drawRivet(5, y, P.hullLight);
    // Twin bright warm armored headlamps
    for (const hy of [17, 59]) {
      s.fillRadialGlow(34, hy, 10, withAlpha(P.fireCore, 150), 0, 1.8);
      s.fillCircle(28, hy, 4.2, P.brassDark);
      s.fillCircle(29, hy, 3.0, P.fireGold);
      s.fillCircle(30, hy, 1.8, P.white);
    }
    s.addOutline(P.ink, 100);
    add('train_nose', s);
  }

  // --- 6. train_bumper (24x68) ---
  {
    const s = new Surface(24, 68);
    // Rear steel bulkhead end-cap
    s.fillRoundedRect(8, 3, 14, 62, 3, P.hull);
    s.fillRect(10, 5, 4, 58, P.hullBevel);
    s.fillRect(18, 5, 3, 58, P.hullDark);
    // Dual hydraulic buffer rams extending left
    for (const by of [14, 48]) {
      s.fillRect(2, by, 8, 6, P.slateMid);
      s.fillRect(1, by - 2, 4, 10, P.hullBevel);
      s.fillRect(1, by - 2, 2, 10, P.hullLight);
    }
    // Central rear coupler jaw
    s.fillRect(3, 30, 7, 8, P.brassDark);
    s.fillRect(4, 32, 5, 4, P.brass);
    // Twin crimson caboose tail lamps
    for (const ly of [8, 58]) {
      s.fillRadialGlow(10, ly, 6, withAlpha(P.dangerRed, 140), 0, 1.6);
      s.fillCircle(12, ly, 3, P.dangerRed);
      s.fillCircle(11.5, ly - 0.5, 1.2, P.fireCore);
    }
    s.addOutline(P.ink, 100);
    add('train_bumper', s);
  }

  // --- 7. train_gangway (24x32) ---
  {
    const s = new Surface(24, 32);
    // Walkable steel gangway bridge deck (y=5..26 => 22px tall)
    s.fillRect(1, 5, 22, 22, P.gangway);
    // Brightened steel tread plate walkway center with subtle corrugated ribs
    s.fillRect(4, 6, 16, 20, P.hullBevel);
    for (let gx = 6; gx <= 18; gx += 4) {
      s.fillRect(gx, 6, 1, 20, P.hullDark);
      s.fillRect(gx + 1, 6, 1, 20, P.hullLight);
    }
    // High-contrast hazard stripes on left/right coupling thresholds
    for (let sy = 6; sy < 26; sy += 4) {
      s.fillRect(1, sy, 3, 2, P.hazardYellow);
      s.fillRect(20, sy, 3, 2, P.hazardYellow);
    }
    // Heavy upper & lower bellows side-rails + brass buffers
    s.fillRect(0, 1, 24, 4, P.hullBevel);
    s.fillRect(0, 27, 24, 4, P.hullDark);
    s.fillRect(9, 1, 6, 4, P.brass);
    s.fillRect(9, 27, 6, 4, P.brass);
    s.strokeRect(0, 1, 24, 30, P.ink, 1);
    add('train_gangway', s);
  }

  // --- 8. station_helm (36x44) ---
  {
    const s = new Surface(36, 44);
    // Armored helm console desk
    s.fillRoundedRect(3, 3, 30, 38, 4, P.hullDark);
    s.fillRoundedRect(5, 5, 26, 34, 3, P.hull);
    s.fillRect(6, 6, 24, 4, P.hullBevel);
    // Illuminated cyan track radar / rail switch sight-glass on right console face
    s.fillRoundedRect(19, 8, 10, 14, 2, P.windshieldDark);
    s.fillRoundedRect(20, 9, 8, 12, 1, P.salvageCyan);
    s.fillRect(21, 12, 6, 1, P.white);
    s.fillRect(21, 15, 6, 1, P.fireCore);
    s.fillRect(21, 18, 6, 1, P.white);
    // Throttle lever quadrant (bottom right)
    s.fillRect(19, 25, 10, 12, P.seam);
    for (const [lx, ly, col] of [
      [21, 28, P.dangerRed],
      [24, 30, P.brassLight],
      [27, 32, P.salvageAmber],
    ]) {
      s.fillRect(lx, 26, 1.5, 9, P.slateMid);
      s.fillCircle(lx + 0.5, ly, 2, col);
    }
    // Classic spoked brass-and-oak Helm Wheel (left side of desk)
    const wx = 12;
    const wy = 22;
    s.strokeCircle(wx, wy, 9.5, 2.6, P.brassDark);
    s.strokeCircle(wx, wy, 9.0, 1.8, P.brassLight);
    for (let a = 0; a < 6; a++) {
      const ang = (a * Math.PI) / 3;
      s.drawThickLine(
        wx + Math.cos(ang) * 2.5,
        wy + Math.sin(ang) * 2.5,
        wx + Math.cos(ang) * 11,
        wy + Math.sin(ang) * 11,
        1.8,
        P.brass,
      );
    }
    s.fillCircle(wx, wy, 3.2, P.brassDark);
    s.fillCircle(wx, wy, 2.0, P.brassLight);
    s.addOutline(P.ink, 100);
    add('station_helm', s);
  }

  // --- 9-11. station_furnace_idle / hot / crit (44x36) ---
  const drawFurnace = (mode) => {
    const s = new Surface(44, 36);
    const bodyCol = mode === 'crit' ? hex('#4A2322') : P.hullDark;
    const bevelCol = mode === 'crit' ? hex('#7A3632') : P.hull;
    // Heavy cast-iron boiler firebox housing
    s.fillRoundedRect(3, 3, 38, 30, 5, bodyCol);
    s.fillRoundedRect(5, 5, 34, 26, 4, bevelCol);
    // Copper pressure bands across cylinder top
    for (const bx of [8, 32]) {
      s.fillRect(bx, 3, 5, 30, P.copperDark);
      s.fillRect(bx + 1, 4, 3, 28, mode === 'crit' ? P.fireGold : P.copper);
      s.fillRect(bx + 1, 6, 1, 24, P.copperLight);
    }
    // Recessed arched firebox opening
    s.fillRoundedRect(14, 8, 16, 20, 4, P.ink);
    if (mode === 'idle') {
      s.fillRadialGlow(22, 18, 9, withAlpha(P.fireMid, 160), 0, 1.3);
      s.fillRoundedRect(16, 11, 12, 14, 3, hex('#7C2D12'));
      s.fillEllipse(22, 19, 5, 4, hex('#D97706'));
      s.fillEllipse(22, 19, 2.5, 2, P.fireGold);
    } else if (mode === 'hot') {
      s.fillRadialGlow(22, 18, 16, withAlpha(P.fireMid, 175), 0, 1.3);
      s.fillRoundedRect(15, 9, 14, 18, 3, P.fireOrange);
      s.fillEllipse(22, 18, 6, 7, P.fireAmber);
      s.fillEllipse(22, 18, 4, 4.5, P.fireGold);
      s.fillEllipse(22, 18, 2, 2.5, P.fireCore);
    } else {
      // Critical overheating furnace!
      s.fillRadialGlow(22, 18, 20, withAlpha(P.fireRed, 220), 0, 1.1);
      s.fillRoundedRect(14, 8, 16, 20, 3, P.fireRed);
      s.fillEllipse(22, 18, 7, 8, P.fireGold);
      s.fillEllipse(22, 18, 4.5, 5.5, P.white);
      // Glowing heat cracks across casing
      s.drawThickLine(7, 10, 13, 14, 1.5, P.fireGold);
      s.drawThickLine(31, 22, 37, 26, 1.5, P.fireGold);
      s.strokeRect(4, 4, 36, 28, withAlpha(P.fireRed, 210), 1.5);
    }
    // Heavy cast-iron grate bars across furnace door
    for (const gx of [17, 21, 25]) {
      s.fillRect(gx, 9, 2, 18, P.seam);
    }
    // Pressure rivets
    for (const ry of [7, 18, 28]) {
      s.drawRivet(5, ry, P.brassLight);
      s.drawRivet(37, ry, P.brassLight);
    }
    s.addOutline(P.ink, 110);
    return s;
  };
  add('station_furnace_idle', drawFurnace('idle'));
  add('station_furnace_hot', drawFurnace('hot'));
  add('station_furnace_crit', drawFurnace('crit'));

  // --- 12. station_vent (30x30) ---
  {
    const s = new Surface(30, 30);
    // Copper steam manifold pipe cross
    s.fillRect(11, 2, 8, 26, P.copperDark);
    s.fillRect(13, 2, 4, 26, P.copper);
    s.fillRect(2, 11, 26, 8, P.copperDark);
    s.fillRect(2, 13, 26, 4, P.copper);
    // Heavy circular red-and-brass steam relief valve wheel
    s.strokeCircle(15, 15, 10, 3.2, P.raiderDark);
    s.strokeCircle(15, 15, 10, 2.0, P.dangerRed);
    for (let a = 0; a < 4; a++) {
      const ang = (a * Math.PI) / 2 + Math.PI / 4;
      s.drawThickLine(15, 15, 15 + Math.cos(ang) * 9.5, 15 + Math.sin(ang) * 9.5, 2.2, P.brass);
    }
    // Center brass nut & white pressure gauge cap
    s.fillCircle(15, 15, 4.5, P.brassDark);
    s.fillCircle(15, 15, 3.2, P.offWhite);
    s.drawThickLine(15, 15, 17, 13, 1.2, P.dangerRed);
    s.addOutline(P.ink, 100);
    add('station_vent', s);
  }

  // --- 13. station_turret_base (36x36) ---
  {
    const s = new Surface(36, 36);
    const cx = 18;
    const cy = 18;
    // Gear teeth around base perimeter
    for (let i = 0; i < 12; i++) {
      const ang = (i * Math.PI * 2) / 12;
      s.fillCircle(cx + Math.cos(ang) * 14.5, cy + Math.sin(ang) * 14.5, 2.3, P.brassDark);
      s.fillCircle(cx + Math.cos(ang) * 14.5, cy + Math.sin(ang) * 14.5, 1.5, P.brass);
    }
    // Armored turret ring plate
    s.fillCircle(cx, cy, 13.5, P.hullDark);
    s.fillCircle(cx, cy, 12.0, P.hull);
    s.strokeCircle(cx, cy, 10.2, 2.2, P.hullBevel);
    // Recessed bearing track + center pivot hub
    s.fillCircle(cx, cy, 7.5, P.seam);
    s.fillCircle(cx, cy, 5.2, P.brassDark);
    s.fillCircle(cx, cy, 3.2, P.brassLight);
    s.addOutline(P.ink, 100);
    add('station_turret_base', s);
  }

  // --- 14. station_turret_barrel (48x20, exact pivot at center 24,10) ---
  {
    const s = new Surface(48, 20);
    // Rear counterweight breech box (x=9..24)
    s.fillRoundedRect(9, 4, 15, 12, 2, P.hullDark);
    s.fillRect(10, 5, 13, 4, P.hullBevel);
    s.fillRect(11, 6, 4, 8, P.brass);
    // Trunnion pivot housing centered on x=24, y=10
    s.fillCircle(24, 10, 6.2, P.hull);
    s.fillCircle(24, 10, 4.2, P.brass);
    s.fillCircle(24, 10, 2.0, P.brassLight);
    // Heavy main cannon barrel extending right (+X: x=26..45)
    s.fillRect(26, 6, 18, 8, P.slateDark);
    s.fillRect(26, 7, 18, 5, P.railDark);
    s.fillRect(26, 7, 18, 2, P.railSpecular);
    // Brass recoil cooling rings
    s.fillRect(30, 5.5, 3, 9, P.brass);
    s.fillRect(30, 6.5, 3, 2, P.brassLight);
    s.fillRect(37, 6, 2.5, 8, P.brass);
    s.fillRect(37, 6.5, 2.5, 2, P.brassLight);
    // Flared muzzle brake tip (x=42..46)
    s.fillRect(42, 4.5, 5, 11, P.hullDark);
    s.fillRect(43, 5.5, 3, 9, P.hullBevel);
    s.fillRect(45, 7, 2, 6, P.ink);
    s.addOutline(P.ink, 100);
    add('station_turret_barrel', s);
  }

  // --- 15. station_harpoon_base (34x34) ---
  {
    const s = new Surface(34, 34);
    // Steel swivel mount frame
    s.fillRoundedRect(4, 4, 26, 26, 4, P.hullDark);
    s.fillRoundedRect(6, 6, 22, 22, 3, P.hull);
    // Wound steel cable winch drum across center
    s.fillRect(8, 10, 18, 14, P.slateDark);
    for (let cx = 9; cx <= 24; cx += 2) {
      s.fillRect(cx, 11, 1, 12, P.railBright);
      s.fillRect(cx + 1, 11, 1, 12, P.railDark);
    }
    // Side brass ratchet flanges
    s.fillRect(6, 8, 3, 18, P.brass);
    s.fillRect(25, 8, 3, 18, P.brass);
    // Cyan magnetic salvage indicator lamp
    s.fillCircle(17, 17, 3.6, P.brassDark);
    s.fillCircle(17, 17, 2.2, P.salvageCyan);
    s.addOutline(P.ink, 100);
    add('station_harpoon_base', s);
  }

  // --- 16. station_harpoon_claw (36x22, centered pivot at 18,11) ---
  {
    const s = new Surface(36, 22);
    // Rear cable shackle ring (x=6..15)
    s.strokeCircle(10, 11, 3.2, 1.8, P.brass);
    // Central forged steel shaft
    s.fillRect(13, 9, 15, 4, P.railBright);
    s.fillRect(13, 11, 15, 2, P.railDark);
    // Brass locking collar centered at x=18
    s.fillRect(16, 7, 5, 8, P.brassDark);
    s.fillRect(17, 8, 3, 6, P.brassLight);
    // Barbed triple grapple spearhead pointing right (+X)
    s.fillPoly(
      [
        [34, 11],
        [25, 4],
        [20, 2],
        [23, 8],
        [28, 11],
        [23, 14],
        [20, 20],
        [25, 18],
      ],
      P.railSpecular,
    );
    s.fillPoly(
      [
        [34, 11],
        [27, 11],
        [23, 14],
        [20, 20],
        [25, 18],
      ],
      P.railDark,
    );
    // Cyan glowing tip glint
    s.fillCircle(31, 11, 1.8, P.salvageCyan);
    s.addOutline(P.ink, 100);
    add('station_harpoon_claw', s);
  }

  // --- 17. station_coal_hopper (34x30) ---
  {
    const s = new Surface(34, 30);
    const rng = mulberry32(202);
    // Iron coal hopper bin walls
    s.fillRoundedRect(2, 2, 30, 26, 3, P.hullDark);
    s.fillRoundedRect(4, 4, 26, 22, 2, P.hullBevel);
    s.fillRect(6, 6, 22, 18, P.ink);
    // Faceted glossy coal nuggets heaped inside
    for (let i = 0; i < 24; i++) {
      const nx = 9 + rng() * 16;
      const ny = 9 + rng() * 12;
      const nr = 2.4 + rng() * 2.2;
      s.fillCircle(nx, ny, nr, P.slateDark);
      s.fillCircle(nx - 0.6, ny - 0.6, nr * 0.72, P.hullBevel);
      if (rng() > 0.4) s.fillRect(nx - 1.2, ny - 1.2, 2, 1.5, P.railBright);
    }
    // Subtle warm ember glints in coal pile + brass hopper corners
    s.fillCircle(14, 14, 1.5, P.fireMid);
    s.fillCircle(20, 17, 1.3, P.fireGold);
    s.fillRect(3, 3, 4, 4, P.brass);
    s.fillRect(27, 3, 4, 4, P.brass);
    s.fillRect(3, 23, 4, 4, P.brass);
    s.fillRect(27, 23, 4, 4, P.brass);
    s.addOutline(P.ink, 100);
    add('station_coal_hopper', s);
  }

  // --- 18. station_extinguisher_rack (28x28) ---
  {
    const s = new Surface(28, 28);
    // Steel wall rack base
    s.fillRoundedRect(2, 4, 24, 20, 3, P.hullDark);
    s.fillRect(4, 6, 20, 16, P.hull);
    // Two bright crimson pressurized extinguisher cylinders
    for (const ex of [9, 19]) {
      s.fillRoundedRect(ex - 3.5, 7, 7, 14, 3, P.raiderDark);
      s.fillRoundedRect(ex - 3, 7.5, 5.5, 13, 2.5, P.dangerRed);
      s.fillRect(ex - 2, 9, 1.5, 9, P.raiderLight);
      // White pressure band
      s.fillRect(ex - 2.5, 13, 5, 2, P.offWhite);
      // Brass valve & black nozzle
      s.fillRect(ex - 1.5, 5, 3, 2.5, P.brassLight);
      s.fillRect(ex + 1, 5.5, 2.5, 1.5, P.ink);
    }
    s.addOutline(P.ink, 100);
    add('station_extinguisher_rack', s);
  }

  // --- 19. station_wrench_bench (32x28) ---
  {
    const s = new Surface(32, 28);
    // Heavy timber & iron repair bench
    s.fillRoundedRect(2, 3, 28, 22, 3, P.hullDark);
    s.fillRoundedRect(4, 5, 24, 18, 2, P.woodDark);
    s.fillRect(5, 6, 22, 16, P.wood);
    s.fillRect(5, 11, 22, 1, P.woodDark);
    s.fillRect(5, 17, 22, 1, P.woodDark);
    // Brass bolts tray (bottom-left)
    s.fillRect(6, 15, 7, 6, P.seam);
    s.fillCircle(8, 17, 1.2, P.brassLight);
    s.fillCircle(11, 18, 1.2, P.brassLight);
    s.fillCircle(9, 19, 1.1, P.brass);
    // Prominent polished-steel mechanic wrench across benchtop
    s.drawThickLine(9, 11, 22, 18, 3.6, P.railDark);
    s.drawThickLine(9, 11, 22, 18, 2.2, P.railSpecular);
    s.fillCircle(23, 18.5, 3.4, P.railBright);
    s.fillCircle(24.8, 19.5, 1.6, P.wood); // open wrench jaw notch
    s.fillCircle(8.5, 10.5, 2.8, P.fixerBase); // bright teal wrench grip end
    s.addOutline(P.ink, 100);
    add('station_wrench_bench', s);
  }

  // --- 20. salvage_stack (32x28) ---
  {
    const s = new Surface(32, 28);
    // Stacked salvaged iron plates & brass supply crates
    s.fillRoundedRect(3, 8, 15, 16, 2, P.woodDark);
    s.fillRect(4, 9, 13, 14, P.salvageAmber);
    s.strokeRect(4, 9, 13, 14, P.brassDark, 1);
    s.drawThickLine(5, 10, 16, 22, 1.5, P.brassDark);
    // Second smaller steel crate offset right
    s.fillRoundedRect(14, 5, 14, 13, 2, P.hullDark);
    s.fillRect(15, 6, 12, 11, P.hullBevel);
    s.fillRect(15, 11, 12, 2, P.brass);
    // Gleaming brass cog sticking out bottom-right
    s.strokeCircle(23, 20, 4.2, 2.2, P.brassLight);
    s.fillCircle(23, 20, 1.8, P.seam);
    s.addOutline(P.ink, 100);
    add('salvage_stack', s);
  }

  // --- 21-36. 4 Crew x 4 Poses (28x28 each) ---
  const crewDefs = [
    { role: 'conductor', base: P.condBase, light: P.condTrim, dark: P.condDark },
    { role: 'stoker', base: P.stokerBase, light: P.stokerLight, dark: P.stokerDark },
    { role: 'gunner', base: P.gunnerBase, light: P.gunnerLight, dark: P.gunnerDark },
    { role: 'fixer', base: P.fixerBase, light: P.fixerLight, dark: P.fixerDark },
  ];
  const poses = ['walk_0', 'walk_1', 'work', 'downed'];
  for (const def of crewDefs) {
    for (const pose of poses) {
      add(`crew_${def.role}_${pose}`, drawCrewSprite(def, pose));
    }
  }

  // --- 37. item_coal (18x18) ---
  {
    const s = new Surface(18, 18);
    s.fillPoly(
      [
        [4, 7],
        [8, 3],
        [14, 5],
        [15, 11],
        [11, 15],
        [5, 14],
        [3, 11],
      ],
      P.slateDark,
    );
    s.fillPoly(
      [
        [5, 7],
        [8, 4],
        [12, 6],
        [10, 10],
        [6, 10],
      ],
      P.hullBevel,
    );
    s.fillRect(7, 5, 3, 2, P.slateLight);
    // Warm ember glow crack
    s.drawThickLine(9, 10, 12, 12, 1.4, P.fireMid);
    s.setPx(10, 11, P.fireGold);
    s.addOutline(P.ink, 100);
    add('item_coal', s);
  }

  // --- 38. item_extinguisher (18x18) ---
  {
    const s = new Surface(18, 18);
    s.fillRoundedRect(5, 5, 8, 11, 3, P.raiderDark);
    s.fillRoundedRect(5.5, 5.5, 6.5, 10, 2.5, P.dangerRed);
    s.fillRect(6.5, 7, 1.5, 7, P.raiderLight);
    s.fillRect(6, 10, 6, 2, P.offWhite);
    // Brass valve + horn nozzle
    s.fillRect(7.5, 2.5, 3, 3, P.brassLight);
    s.drawThickLine(10, 3.5, 14, 5.5, 1.8, P.ink);
    s.fillCircle(14.5, 6, 1.5, P.hullBevel);
    s.addOutline(P.ink, 100);
    add('item_extinguisher', s);
  }

  // --- 39. item_wrench (18x18) ---
  {
    const s = new Surface(18, 18);
    s.drawThickLine(5, 13, 12, 6, 3.4, P.railDark);
    s.drawThickLine(5, 13, 12, 6, 2.0, P.railSpecular);
    // Open jaw head top-right
    s.fillCircle(13, 5, 3.4, P.railBright);
    s.fillCircle(14.8, 3.2, 1.7, [0, 0, 0, 0]);
    // Clear jaw notch cleanly
    s.clearRect(13, 2, 4, 3);
    // Teal handle grip bottom-left
    s.fillCircle(4.5, 13.5, 2.5, P.fixerBase);
    s.fillCircle(4.5, 13.5, 1.2, P.fixerLight);
    s.addOutline(P.ink, 100);
    add('item_wrench', s);
  }

  // --- 40. item_scrap (18x18) ---
  {
    const s = new Surface(18, 18);
    // Gleaming brass gear + amber ingot
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      s.fillCircle(9 + Math.cos(a) * 5.2, 9 + Math.sin(a) * 5.2, 1.7, P.brassDark);
      s.fillCircle(9 + Math.cos(a) * 5.2, 9 + Math.sin(a) * 5.2, 1.1, P.salvageAmber);
    }
    s.fillCircle(9, 9, 4.6, P.brassDark);
    s.fillCircle(9, 9, 3.8, P.brassLight);
    s.fillCircle(9, 9, 1.6, P.seam);
    s.addOutline(P.ink, 100);
    add('item_scrap', s);
  }

  // --- 41. track_tile (128x56 — seamless horizontal wrap) ---
  {
    const s = new Surface(128, 56);
    const rng = mulberry32(303);
    // Crushed gravel ballast bed (feathered at top/bottom, seamless X)
    for (let py = 3; py < 53; py++) {
      const edgeDist = Math.min(py - 3, 52 - py);
      const alpha = edgeDist < 5 ? Math.round((edgeDist / 5) * 235) : 245;
      for (let px = 0; px < 128; px++) {
        const n = rng();
        const col = n > 0.65 ? P.ballastLight : n > 0.2 ? P.ballastDark : P.ashShadow;
        s.blendPx(px, py, withAlpha(col, alpha));
      }
    }
    // 4 evenly-spaced weathered timber sleepers (128 / 4 = 32px pitch)
    for (const sx of [12, 44, 76, 108]) {
      s.fillRect(sx, 7, 10, 42, P.sleeperDark);
      s.fillRect(sx + 1, 8, 8, 40, P.sleeper);
      s.fillRect(sx + 2, 8, 2, 40, P.sleeperLight);
      // Iron tie plates & spikes under both rails
      for (const ry of [12, 40]) {
        s.fillRect(sx + 1, ry - 1, 8, 6, P.hullDark);
        s.setPx(sx + 2, ry, P.railBright);
        s.setPx(sx + 7, ry + 3, P.railBright);
      }
    }
    // Twin continuous gleaming steel rails (seamless X = 0..127)
    for (const ry of [12, 40]) {
      s.fillRect(0, ry - 1, 128, 1, withAlpha(P.ink, 190));
      s.fillRect(0, ry, 128, 4, P.railDark);
      s.fillRect(0, ry, 128, 2, P.railBright);
      s.fillRect(0, ry, 128, 1, P.railSpecular);
      s.fillRect(0, ry + 4, 128, 1, withAlpha(P.ink, 180));
    }
    add('track_tile', s, { x: 0, y: 0.5 });
  }

  // --- 42. switch_chevron (36x28) ---
  {
    const s = new Surface(36, 28);
    // Double nested high-visibility amber rail-switch chevrons pointing right (+X)
    const drawChev = (ox, col, hi) => {
      s.fillPoly(
        [
          [ox, 4],
          [ox + 8, 4],
          [ox + 18, 14],
          [ox + 8, 24],
          [ox, 24],
          [ox + 10, 14],
        ],
        col,
      );
      s.fillPoly(
        [
          [ox + 2, 6],
          [ox + 6, 6],
          [ox + 14, 14],
          [ox + 6, 22],
          [ox + 2, 22],
          [ox + 10, 14],
        ],
        hi,
      );
    };
    drawChev(3, P.chevron, P.brightYellow);
    drawChev(15, P.chevron, P.fireCore);
    s.addOutline(P.ink, 100);
    add('switch_chevron', s);
  }

  // --- 43. prop_mesa_0 (160x96) ---
  {
    const s = new Surface(160, 96);
    // Wide flat-topped Ash Wastes canyon mesa silhouette
    s.fillPoly(
      [
        [4, 92],
        [24, 48],
        [36, 24],
        [124, 22],
        [136, 46],
        [156, 92],
      ],
      P.mesa,
    );
    // Top-left sunlit canyon plateau cap & terrace rim
    s.fillPoly(
      [
        [36, 24],
        [124, 22],
        [118, 34],
        [32, 35],
      ],
      P.mesaLit,
    );
    s.fillPoly(
      [
        [24, 48],
        [82, 46],
        [74, 58],
        [18, 60],
      ],
      withAlpha(P.mesaLit, 180),
    );
    // Deep cliff shadow striations on right slope
    s.fillPoly(
      [
        [110, 28],
        [124, 22],
        [136, 46],
        [156, 92],
        [116, 92],
      ],
      P.mesaDark,
    );
    // Vertical erosion gullies
    for (const gx of [46, 68, 92, 114]) {
      s.drawThickLine(gx, 36, gx - 5, 86, 2.5, withAlpha(P.ink, 95));
    }
    // Soft feathered ash base clipped strictly inside mesa polygon pixels
    for (let py = 80; py < 94; py++) {
      const t = (py - 80) / 14;
      for (let px = 4; px < 156; px++) {
        if (s.getPx(px, py)[3] > 100) {
          s.blendPx(px, py, withAlpha(P.ashShadow, Math.round(t * 210)));
        }
      }
    }
    add('prop_mesa_0', s);
  }

  // --- 44. prop_mesa_1 (128x80) ---
  {
    const s = new Surface(128, 80);
    // Craggy twin-spire volcanic ash ridge
    s.fillPoly(
      [
        [4, 76],
        [22, 34],
        [38, 12],
        [52, 20],
        [62, 44],
        [78, 22],
        [94, 18],
        [110, 48],
        [124, 76],
      ],
      P.mesa,
    );
    // Lit left facets
    s.fillPoly(
      [
        [22, 34],
        [38, 12],
        [44, 44],
        [16, 68],
      ],
      P.mesaLit,
    );
    s.fillPoly(
      [
        [78, 22],
        [94, 18],
        [86, 52],
        [72, 58],
      ],
      P.mesaLit,
    );
    // Dark shadow faces
    s.fillPoly(
      [
        [44, 18],
        [52, 20],
        [62, 44],
        [56, 76],
        [40, 76],
      ],
      P.mesaDark,
    );
    s.fillPoly(
      [
        [94, 18],
        [110, 48],
        [124, 76],
        [96, 76],
      ],
      P.mesaDark,
    );
    add('prop_mesa_1', s);
  }

  // --- 45. prop_ruin_0 (96x64) ---
  {
    const s = new Surface(96, 64);
    // Ash mound base
    s.fillEllipse(48, 54, 42, 9, P.ashShadow);
    s.fillEllipse(46, 52, 36, 7, P.ash);
    // Weathered collapsed frontier iron rail gantry / water-tower girders
    s.drawThickLine(20, 52, 28, 14, 4, P.mesaDark);
    s.drawThickLine(20, 52, 28, 14, 2, P.copperDark);
    s.drawThickLine(48, 52, 44, 14, 4, P.mesaDark);
    s.drawThickLine(48, 52, 44, 14, 2, P.copperDark);
    // Cross-bracing X-truss
    s.drawThickLine(24, 44, 45, 26, 2.2, P.hullDark);
    s.drawThickLine(46, 44, 26, 26, 2.2, P.hullDark);
    // Broken tilted top rusted iron tank / beam leaning right
    s.fillPoly(
      [
        [18, 12],
        [64, 16],
        [62, 24],
        [16, 20],
      ],
      P.hullDark,
    );
    s.fillPoly(
      [
        [20, 13],
        [62, 17],
        [61, 20],
        [19, 16],
      ],
      P.copperDark,
    );
    // Snapped dangling steel girder on right
    s.drawThickLine(62, 20, 78, 46, 3.2, P.hullDark);
    s.drawThickLine(62, 20, 78, 46, 1.5, P.copper);
    s.addOutline(P.ink, 110);
    add('prop_ruin_0', s);
  }

  // --- 46. prop_dune_0 (144x56) ---
  {
    const s = new Surface(144, 56);
    const rng = mulberry32(404);
    // Sweeping Ash Wastes wind-carved dune ridge
    s.fillPoly(
      [
        [4, 48],
        [32, 24],
        [64, 12],
        [96, 18],
        [140, 46],
        [136, 52],
        [8, 52],
      ],
      P.ash,
    );
    // Sunlit windward crest
    s.fillPoly(
      [
        [12, 44],
        [36, 22],
        [64, 12],
        [88, 18],
        [66, 28],
        [26, 46],
      ],
      P.dune,
    );
    s.drawThickLine(34, 24, 64, 13, 2.5, P.duneLight);
    s.drawThickLine(64, 13, 94, 18, 2.0, P.duneLight);
    // Lee shadow slope
    s.fillPoly(
      [
        [66, 26],
        [96, 18],
        [138, 46],
        [134, 51],
        [54, 51],
      ],
      withAlpha(P.ashShadow, 190),
    );
    // Subtle wind-blown ash speckles
    for (let i = 0; i < 40; i++) {
      const px = 16 + Math.floor(rng() * 112);
      const py = 22 + Math.floor(rng() * 26);
      if (s.getPx(px, py)[3] > 180) {
        s.blendPx(px, py, withAlpha(P.duneLight, 95));
      }
    }
    add('prop_dune_0', s);
  }

  // --- 47. hazard_rockfall (64x64) ---
  {
    const rock = new Surface(64, 64);
    // Cluster of craggy angular slate/basalt boulders (outlined cleanly without boxing in the glow)
    const drawBoulder = (pts, baseCol, hiCol, darkCol) => {
      rock.fillPoly(pts, baseCol);
      const hiPts = pts.slice(0, Math.max(3, Math.ceil(pts.length * 0.6)));
      rock.fillPoly(hiPts, hiCol);
      const [x0, y0] = pts[0];
      const [xm, ym] = pts[Math.floor(pts.length / 2)];
      rock.drawThickLine(x0, y0, xm, ym, 1.5, darkCol);
    };
    drawBoulder(
      [
        [12, 34],
        [18, 16],
        [34, 11],
        [48, 22],
        [44, 44],
        [24, 48],
      ],
      P.slateMid,
      P.slateLight,
      P.slateDark,
    );
    drawBoulder(
      [
        [30, 32],
        [40, 20],
        [54, 28],
        [52, 46],
        [36, 50],
      ],
      P.hullDark,
      P.hullBevel,
      P.ink,
    );
    drawBoulder(
      [
        [14, 40],
        [24, 30],
        [36, 38],
        [32, 53],
        [16, 50],
      ],
      P.hull,
      P.hullLight,
      P.seam,
    );
    // Bright semantic warning triangle badge on boulder crown
    rock.fillPoly(
      [
        [32, 21],
        [40, 35],
        [24, 35],
      ],
      P.ink,
    );
    rock.fillPoly(
      [
        [32, 23],
        [38, 34],
        [26, 34],
      ],
      P.brightYellow,
    );
    rock.fillRect(31, 26, 2, 4, P.dangerRed);
    rock.fillRect(31, 31, 2, 2, P.dangerRed);
    rock.addOutline(P.ink, 110);

    // Composite rock over soft danger glow & rubble dust without black-outlining the aura
    const s = new Surface(64, 64);
    s.fillRadialGlow(32, 32, 30, withAlpha(P.dangerRed, 115), 0, 1.5);
    s.fillEllipse(32, 37, 25, 19, withAlpha(P.ashShadow, 190));
    s.compositeFrom(rock, 0, 0);
    add('hazard_rockfall', s);
  }

  // --- 48. hazard_broken_rail (72x56) ---
  {
    const s = new Surface(72, 56);
    // Gaping black chasm / sinkhole tearing across track
    s.fillRadialGlow(36, 28, 30, withAlpha(P.dangerRed, 110), 0, 1.4);
    s.fillPoly(
      [
        [12, 10],
        [34, 5],
        [58, 9],
        [64, 28],
        [56, 48],
        [32, 51],
        [10, 44],
        [7, 26],
      ],
      P.ashShadow,
    );
    s.fillPoly(
      [
        [16, 14],
        [35, 9],
        [53, 13],
        [58, 28],
        [51, 43],
        [32, 46],
        [15, 39],
        [13, 26],
      ],
      hex('#0D0A0B'),
    );
    // Jagged broken & curled steel rails sticking into abyss
    for (const ry of [13, 41]) {
      // Left snapped rail curling down/up
      s.drawThickLine(2, ry, 18, ry, 4, P.railDark);
      s.drawThickLine(2, ry, 18, ry, 2, P.railBright);
      s.drawThickLine(18, ry, 25, ry + (ry < 28 ? 5 : -5), 3, P.railSpecular);
      // Right snapped rail
      s.drawThickLine(70, ry, 54, ry, 4, P.railDark);
      s.drawThickLine(70, ry, 54, ry, 2, P.railBright);
      s.drawThickLine(54, ry, 47, ry + (ry < 28 ? 6 : -6), 3, P.railSpecular);
    }
    // Splintered wood sleepers at crater edges
    s.drawThickLine(12, 8, 17, 22, 4, P.sleeper);
    s.drawThickLine(57, 34, 62, 48, 4, P.sleeper);
    // High-contrast red/yellow hazard tape bars on left & right lips
    for (let i = 0; i < 4; i++) {
      const col = i % 2 === 0 ? P.dangerRed : P.brightYellow;
      s.fillRect(6, 18 + i * 5, 5, 4, col);
      s.fillRect(61, 18 + i * 5, 5, 4, col);
    }
    // Bright crimson 'X' danger center indicator
    s.drawThickLine(29, 21, 43, 35, 3.2, P.dangerRed);
    s.drawThickLine(43, 21, 29, 35, 3.2, P.dangerRed);
    s.addOutline(P.ink, 110);
    add('hazard_broken_rail', s);
  }

  // --- 49. loot_crate (48x48) ---
  {
    const crate = new Surface(48, 48);
    // Reinforced brass & amber frontier supply crate
    crate.fillRoundedRect(11, 11, 26, 26, 3, P.brassDark);
    crate.fillRoundedRect(13, 13, 22, 22, 2, P.salvageAmber);
    crate.fillRect(14, 14, 20, 4, P.fireGold);
    crate.drawThickLine(14, 14, 34, 34, 2.2, P.brassDark);
    crate.drawThickLine(34, 14, 14, 34, 2.2, P.brassDark);
    crate.fillRect(12, 12, 5, 5, P.brassLight);
    crate.fillRect(31, 12, 5, 5, P.brassLight);
    crate.fillRect(12, 31, 5, 5, P.brassLight);
    crate.fillRect(31, 31, 5, 5, P.brassLight);
    crate.fillCircle(24, 24, 4.2, P.ink);
    crate.fillCircle(24, 24, 2.8, P.fireCore);
    crate.addOutline(P.ink, 110);

    // Layer glowing cyan salvage beacon ring cleanly behind crate without black-blobbing the aura
    const s = new Surface(48, 48);
    s.fillRadialGlow(24, 24, 23, withAlpha(P.salvageCyan, 130), 0, 1.45);
    s.strokeCircle(24, 24, 20.5, 2.2, P.salvageCyan);
    s.strokeCircle(24, 24, 18.0, 1.0, withAlpha(P.gunnerLight, 195));
    s.compositeFrom(crate, 0, 0);
    add('loot_crate', s);
  }

  // --- 50. loot_wreck (64x56) ---
  {
    const wreck = new Surface(64, 56);
    // Half-buried twisted armored railcar / boiler wreck
    wreck.fillPoly(
      [
        [10, 34],
        [18, 16],
        [48, 12],
        [54, 28],
        [44, 44],
        [16, 42],
      ],
      P.hullDark,
    );
    wreck.fillPoly(
      [
        [14, 32],
        [20, 18],
        [44, 15],
        [49, 26],
        [40, 38],
        [18, 37],
      ],
      P.hull,
    );
    wreck.fillRoundedRect(22, 19, 18, 14, 3, P.brassDark);
    wreck.fillRoundedRect(24, 20, 14, 12, 2, P.salvageAmber);
    wreck.fillRect(25, 21, 12, 3, P.fireCore);
    wreck.drawThickLine(14, 24, 24, 26, 3.2, P.copper);
    wreck.drawThickLine(40, 22, 52, 18, 3.2, P.copperLight);
    wreck.drawThickLine(38, 34, 50, 40, 3.0, P.railBright);
    wreck.fillCircle(31, 26, 2.2, P.white);
    wreck.addOutline(P.ink, 110);

    // Glowing cyan salvage beacon ring cleanly behind twisted wreck
    const s = new Surface(64, 56);
    s.fillRadialGlow(32, 28, 28, withAlpha(P.salvageCyan, 135), 0, 1.45);
    s.strokeCircle(32, 28, 25.0, 2.2, P.salvageCyan);
    s.strokeCircle(32, 28, 22.5, 1.0, withAlpha(P.gunnerLight, 185));
    s.compositeFrom(wreck, 0, 0);
    add('loot_wreck', s);
  }

  // --- 51. raider_skiff (56x36, facing +X right) ---
  {
    const s = new Surface(56, 36);
    // Twin armored outrigger dust-skis
    s.fillRoundedRect(6, 3, 38, 5, 2, P.hullDark);
    s.fillRect(8, 4, 34, 2, P.hullBevel);
    s.fillRoundedRect(6, 28, 38, 5, 2, P.hullDark);
    s.fillRect(8, 29, 34, 2, P.hullBevel);
    // Struts joining skis to central wedge hull
    s.fillRect(18, 7, 4, 22, P.slateMid);
    s.fillRect(32, 7, 4, 22, P.slateMid);
    // Aggressive crimson-and-rust wedge chassis pointing right
    s.fillPoly(
      [
        [6, 12],
        [24, 8],
        [52, 18],
        [24, 28],
        [6, 24],
      ],
      P.raiderDark,
    );
    s.fillPoly(
      [
        [10, 13],
        [24, 10],
        [48, 18],
        [24, 26],
        [10, 23],
      ],
      P.raiderRed,
    );
    // Top-left armor highlight & dark cockpit canopy
    s.fillPoly(
      [
        [14, 13],
        [25, 11],
        [40, 17],
        [22, 17],
      ],
      P.raiderLight,
    );
    s.fillEllipse(23, 18, 6.5, 4.2, P.ink);
    s.fillEllipse(24, 18, 4.5, 2.8, P.brassDark);
    // Forward nose blaster & glowing amber headlamps
    s.fillRect(42, 16.5, 11, 3, P.railBright);
    s.fillCircle(39, 13, 2.0, P.fireGold);
    s.fillCircle(39, 23, 2.0, P.fireGold);
    // Rear twin glowing exhaust thruster vents
    s.fillRect(3, 13, 4, 4, P.fireMid);
    s.fillRect(3, 19, 4, 4, P.fireMid);
    s.addOutline(P.ink, 100);
    add('raider_skiff', s);
  }

  // --- 52. raider_gun_truck (76x48, facing +X right) ---
  {
    const s = new Surface(76, 48);
    // 6 heavy rugged off-road armored tires
    for (const wx of [12, 32, 54]) {
      s.fillRoundedRect(wx, 2, 12, 7, 2, P.ink);
      s.fillRect(wx + 2, 3, 8, 5, P.slateDark);
      s.fillRoundedRect(wx, 39, 12, 7, 2, P.ink);
      s.fillRect(wx + 2, 40, 8, 5, P.slateDark);
    }
    // Heavy armored war-rig hull
    s.fillRoundedRect(6, 8, 60, 32, 4, P.raiderDark);
    s.fillRoundedRect(8, 10, 56, 28, 3, P.raiderRed);
    // Riveted dark-steel armor side skirts
    s.fillRect(8, 9, 54, 4, P.hullDark);
    s.fillRect(8, 35, 54, 4, P.hullDark);
    // Spiked iron ramming grille on front (+X)
    s.fillRect(64, 11, 5, 26, P.hullBevel);
    for (const sy of [13, 20, 27, 34]) {
      s.fillPoly(
        [
          [68, sy - 2],
          [74, sy],
          [68, sy + 2],
        ],
        P.railSpecular,
      );
    }
    // Armored cab slit windshield & twin amber fog lights
    s.fillRect(46, 13, 10, 22, P.hullDark);
    s.fillRect(54, 15, 4, 18, P.fireAmber);
    s.fillCircle(65, 13, 2.3, P.fireCore);
    s.fillCircle(65, 35, 2.3, P.fireCore);
    // Rear flatbed heavy rotary cannon turret
    s.fillCircle(26, 24, 10.5, P.hullDark);
    s.fillCircle(26, 24, 8.5, P.hullBevel);
    s.fillCircle(26, 24, 4.5, P.brass);
    s.fillRect(28, 21.5, 18, 5, P.slateDark);
    s.fillRect(28, 22.5, 18, 2.5, P.railBright);
    // Twin rear smoke exhaust pipes
    s.fillRect(3, 13, 4, 4, P.hull);
    s.fillRect(3, 31, 4, 4, P.hull);
    s.addOutline(P.ink, 100);
    add('raider_gun_truck', s);
  }

  // --- 53. proj_cannon (22x12, pointing +X) ---
  {
    const s = new Surface(22, 12);
    s.fillRadialGlow(14, 6, 8, withAlpha(P.fireAmber, 180), 0, 1.4);
    // Tracer flame wake left
    s.fillPoly(
      [
        [1, 6],
        [11, 2],
        [11, 10],
      ],
      P.fireMid,
    );
    // Molten brass artillery shell body
    s.fillEllipse(14, 6, 6.5, 3.6, P.fireGold);
    s.fillEllipse(15.5, 6, 4.2, 2.2, P.white);
    add('proj_cannon', s);
  }

  // --- 54. proj_raider_bolt (18x10, pointing +X) ---
  {
    const s = new Surface(18, 10);
    s.fillRadialGlow(10, 5, 6.5, withAlpha(P.dangerRed, 185), 0, 1.4);
    s.fillPoly(
      [
        [1, 5],
        [9, 2],
        [16, 5],
        [9, 8],
      ],
      P.dangerRed,
    );
    s.fillPoly(
      [
        [5, 5],
        [10, 3],
        [15, 5],
        [10, 7],
      ],
      P.brightYellow,
    );
    s.fillRect(10, 4, 4, 2, P.white);
    add('proj_raider_bolt', s);
  }

  // --- 55. proj_raider_shell (24x14, pointing +X) ---
  {
    const s = new Surface(24, 14);
    s.fillRadialGlow(13, 7, 9, withAlpha(P.fireOrange, 165), 0, 1.5);
    // Fiery wake tail
    s.fillPoly(
      [
        [1, 7],
        [10, 3],
        [10, 11],
      ],
      P.fireOrange,
    );
    // Dark armored warhead + glowing incendiary nose ring
    s.fillEllipse(14, 7, 7.5, 4.5, P.hullDark);
    s.fillEllipse(14, 6.5, 6.0, 3.2, P.hullBevel);
    s.fillRect(15, 3.5, 3, 7, P.dangerRed);
    s.fillCircle(19.5, 7, 2.2, P.fireGold);
    s.addOutline(P.ink, 110);
    add('proj_raider_shell', s);
  }

  // --- 56-58. fx_fire_0 / fx_fire_1 / fx_fire_2 (36x36 each) ---
  const drawFire = (frameIdx) => {
    const s = new Surface(36, 36);
    const swayA = frameIdx === 0 ? -3 : frameIdx === 1 ? 3 : 0;
    const swayB = frameIdx === 0 ? 3 : frameIdx === 1 ? -2 : -3;
    const peakY = frameIdx === 0 ? 4 : frameIdx === 1 ? 6 : 3;
    // Warm glow base
    s.fillRadialGlow(18, 20, 16, withAlpha(P.fireOrange, 165), 0, 1.4);
    // Outer crimson-orange flame tongues
    s.fillPoly(
      [
        [8, 28],
        [6, 18],
        [12 + swayB, 9],
        [15, 14],
        [18 + swayA, peakY],
        [23, 13],
        [28 + swayB * 0.5, 10],
        [30, 20],
        [27, 29],
        [18, 32],
      ],
      P.fireOrange,
    );
    // Mid bright amber flame body
    s.fillPoly(
      [
        [11, 28],
        [10, 19],
        [14 + swayB * 0.6, 13],
        [18 + swayA * 0.8, peakY + 5],
        [24, 15],
        [26, 24],
        [18, 30],
      ],
      P.fireAmber,
    );
    // White-gold hot heart
    s.fillEllipse(18 + swayA * 0.3, 23, 5.2, 6.2, P.fireCore);
    s.fillEllipse(18 + swayA * 0.2, 24, 2.8, 3.5, P.white);
    // Dancing detached embers
    s.fillCircle(10 + swayA, 7 + frameIdx * 2, 1.4, P.fireGold);
    s.fillCircle(26 - swayA, 8 + ((frameIdx + 1) % 3) * 2, 1.3, P.fireCore);
    add(`fx_fire_${frameIdx}`, s);
  };
  drawFire(0);
  drawFire(1);
  drawFire(2);

  // --- 59. fx_breach (36x36) ---
  {
    const s = new Surface(36, 36);
    // Jagged curled steel shards around hull rupture
    s.fillPoly(
      [
        [6, 18],
        [11, 7],
        [22, 5],
        [31, 13],
        [29, 25],
        [21, 31],
        [10, 28],
      ],
      P.hullBevel,
    );
    // Pitch-dark jagged interior breach tear
    s.fillPoly(
      [
        [10, 18],
        [14, 10],
        [22, 9],
        [27, 15],
        [25, 24],
        [19, 27],
        [12, 24],
      ],
      hex('#0C0A10'),
    );
    // Crackling cyan electric/steam arc + yellow weld sparks
    s.drawThickLine(11, 14, 18, 17, 1.8, P.salvageCyan);
    s.drawThickLine(18, 17, 25, 13, 1.8, P.gunnerLight);
    s.drawThickLine(14, 24, 20, 20, 1.6, P.salvageCyan);
    s.drawThickLine(20, 20, 26, 23, 1.4, P.sparkYellow);
    s.fillCircle(12, 12, 1.8, P.sparkYellow);
    s.fillCircle(26, 22, 1.8, P.sparkYellow);
    s.fillCircle(18, 17, 1.5, P.white);
    s.addOutline(P.ink, 110);
    add('fx_breach', s);
  }

  // --- 60-61. fx_steam_0 / fx_steam_1 (32x32) ---
  {
    const s0 = new Surface(32, 32);
    for (const [cx, cy, r, a] of [
      [13, 16, 9.5, 205],
      [20, 14, 9.0, 215],
      [17, 20, 8.5, 195],
      [15, 13, 7.5, 235],
    ]) {
      s0.fillRadialGlow(cx, cy, r, withAlpha(P.steamGray, a), 0, 1.15);
      s0.fillRadialGlow(cx - 1, cy - 1, r * 0.72, withAlpha(P.white, a), 0, 1.1);
    }
    add('fx_steam_0', s0);

    const s1 = new Surface(32, 32);
    for (const [cx, cy, r, a] of [
      [10, 17, 8.5, 195],
      [17, 13, 10.0, 225],
      [23, 18, 8.0, 205],
      [16, 21, 8.5, 190],
    ]) {
      s1.fillRadialGlow(cx, cy, r, withAlpha(P.steamGray, a), 0, 1.15);
      s1.fillRadialGlow(cx - 1, cy - 1, r * 0.7, withAlpha(P.white, a), 0, 1.1);
    }
    add('fx_steam_1', s1);
  }

  // --- 62. fx_spark (16x16) ---
  {
    const s = new Surface(16, 16);
    s.fillRadialGlow(8, 8, 7.5, withAlpha(P.fireMid, 200), 0, 1.5);
    // Crisp 4-point glowing star
    s.fillPoly(
      [
        [8, 1],
        [9.8, 6.2],
        [15, 8],
        [9.8, 9.8],
        [8, 15],
        [6.2, 9.8],
        [1, 8],
        [6.2, 6.2],
      ],
      P.sparkYellow,
    );
    s.fillCircle(8, 8, 2.3, P.white);
    add('fx_spark', s);
  }

  // --- 63. fx_muzzle (36x28, pointing +X) ---
  {
    const s = new Surface(36, 28);
    s.fillRadialGlow(12, 14, 13, withAlpha(P.fireMid, 200), 0, 1.4);
    // Dynamic spiky muzzle flash burst pointing right
    s.fillPoly(
      [
        [3, 14],
        [9, 4],
        [15, 10],
        [25, 3],
        [20, 11],
        [34, 14],
        [20, 17],
        [25, 25],
        [15, 18],
        [9, 24],
      ],
      P.fireMid,
    );
    s.fillPoly(
      [
        [5, 14],
        [11, 7],
        [16, 11],
        [28, 14],
        [16, 17],
        [11, 21],
      ],
      P.sparkYellow,
    );
    s.fillEllipse(12, 14, 5.5, 3.8, P.white);
    add('fx_muzzle', s);
  }

  // --- 64. fx_rally_reticle (44x44, pure white for role tinting) ---
  {
    const s = new Surface(44, 44);
    // Subtle dark shadow backing + crisp pure-white segmented circle & 4 corner brackets
    const drawBrackets = (col, off) => {
      // 4 tactical corner L-brackets
      const corners = [
        [5, 5, 1, 1],
        [38, 5, -1, 1],
        [5, 38, 1, -1],
        [38, 38, -1, -1],
      ];
      for (const [cx, cy, sx, sy] of corners) {
        s.drawThickLine(cx + off, cy + off, cx + sx * 9 + off, cy + off, 2.6, col);
        s.drawThickLine(cx + off, cy + off, cx + off, cy + sy * 9 + off, 2.6, col);
      }
      // Dashed inner ring (4 arcs)
      for (let q = 0; q < 4; q++) {
        const start = q * (Math.PI / 2) + 0.35;
        const end = (q + 1) * (Math.PI / 2) - 0.35;
        for (let t = 0; t <= 12; t++) {
          const a = start + ((end - start) * t) / 12;
          s.fillCircle(22 + Math.cos(a) * 14 + off, 22 + Math.sin(a) * 14 + off, 1.3, col);
        }
      }
      // Center pinpoint cross ticks
      s.fillRect(21 + off, 16 + off, 2, 4, col);
      s.fillRect(21 + off, 24 + off, 2, 4, col);
      s.fillRect(16 + off, 21 + off, 4, 2, col);
      s.fillRect(24 + off, 21 + off, 4, 2, col);
    };
    drawBrackets(withAlpha(P.ink, 190), 1);
    drawBrackets(P.white, 0);
    add('fx_rally_reticle', s);
  }

  return frames;
}

// ============================================================================
// Shelf Packer + Programmatic Integrity Verification
// ============================================================================

function packAtlas(frames, atlasWidth = 1024, padding = 4) {
  // Sort tallest first (keeping deterministic order by name for ties)
  const ordered = [...frames].sort((a, b) => {
    if (b.surface.h !== a.surface.h) return b.surface.h - a.surface.h;
    if (b.surface.w !== a.surface.w) return b.surface.w - a.surface.w;
    return a.name.localeCompare(b.name);
  });

  let cursorX = padding;
  let cursorY = padding;
  let shelfH = 0;
  const placed = [];

  for (const item of ordered) {
    const { w, h } = item.surface;
    if (cursorX + w + padding > atlasWidth) {
      cursorX = padding;
      cursorY += shelfH + padding;
      shelfH = 0;
    }
    placed.push({
      ...item,
      x: cursorX,
      y: cursorY,
      w,
      h,
    });
    cursorX += w + padding;
    if (h > shelfH) shelfH = h;
  }

  const usedHeight = cursorY + shelfH + padding;
  // Next power of 2 height (at least 512)
  let atlasHeight = 256;
  while (atlasHeight < usedHeight) atlasHeight *= 2;

  const atlas = new Surface(atlasWidth, atlasHeight);
  for (const p of placed) {
    atlas.blitFrom(p.surface, p.x, p.y);
  }

  return { atlas, atlasWidth, atlasHeight, placed };
}

function verifyAtlas(placed, atlasWidth, atlasHeight, expectedNames) {
  const actualSet = new Set(placed.map((p) => p.name));
  const expectedSet = new Set(expectedNames);

  const missing = expectedNames.filter((n) => !actualSet.has(n));
  const extra = [...actualSet].filter((n) => !expectedSet.has(n));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `Frame contract mismatch! Missing: [${missing.join(', ')}], Extra: [${extra.join(', ')}]`,
    );
  }

  // Bounds & padding check
  for (const p of placed) {
    if (p.x < 0 || p.y < 0 || p.x + p.w > atlasWidth || p.y + p.h > atlasHeight) {
      throw new Error(`Out-of-bounds frame ${p.name}: (${p.x},${p.y},${p.w},${p.h})`);
    }
    // Check non-empty pixel content
    let opaqueCount = 0;
    for (let i = 3; i < p.surface.data.length; i += 4) {
      if (p.surface.data[i] > 10) opaqueCount++;
    }
    if (opaqueCount === 0) {
      throw new Error(`Frame ${p.name} has zero visible pixels!`);
    }
  }

  // Overlap check (strictly >= 2px padding between all pairs)
  for (let i = 0; i < placed.length; i++) {
    const a = placed[i];
    for (let j = i + 1; j < placed.length; j++) {
      const b = placed[j];
      const overlapX = a.x < b.x + b.w + 2 && a.x + a.w + 2 > b.x;
      const overlapY = a.y < b.y + b.h + 2 && a.y + a.h + 2 > b.y;
      if (overlapX && overlapY) {
        throw new Error(`Frame overlap / insufficient padding between ${a.name} and ${b.name}`);
      }
    }
  }
}

// Exact closed frame contract from PLAN.md Section 5
const EXPECTED_CONTRACT_FRAMES = [
  // Train Cars & Fixtures (20)
  'car_cargo',
  'car_weapons',
  'car_boiler',
  'car_cab',
  'train_nose',
  'train_bumper',
  'train_gangway',
  'station_helm',
  'station_furnace_idle',
  'station_furnace_hot',
  'station_furnace_crit',
  'station_vent',
  'station_turret_base',
  'station_turret_barrel',
  'station_harpoon_base',
  'station_harpoon_claw',
  'station_coal_hopper',
  'station_extinguisher_rack',
  'station_wrench_bench',
  'salvage_stack',
  // 4 Crew x 4 Poses (16)
  'crew_conductor_walk_0',
  'crew_conductor_walk_1',
  'crew_conductor_work',
  'crew_conductor_downed',
  'crew_stoker_walk_0',
  'crew_stoker_walk_1',
  'crew_stoker_work',
  'crew_stoker_downed',
  'crew_gunner_walk_0',
  'crew_gunner_walk_1',
  'crew_gunner_work',
  'crew_gunner_downed',
  'crew_fixer_walk_0',
  'crew_fixer_walk_1',
  'crew_fixer_work',
  'crew_fixer_downed',
  // Held Items (4)
  'item_coal',
  'item_extinguisher',
  'item_wrench',
  'item_scrap',
  // Track, Terrain & Props (6)
  'track_tile',
  'switch_chevron',
  'prop_mesa_0',
  'prop_mesa_1',
  'prop_ruin_0',
  'prop_dune_0',
  // Hazards, Salvage, Raiders & Projectiles (9)
  'hazard_rockfall',
  'hazard_broken_rail',
  'loot_crate',
  'loot_wreck',
  'raider_skiff',
  'raider_gun_truck',
  'proj_cannon',
  'proj_raider_bolt',
  'proj_raider_shell',
  // Crises & FX (9)
  'fx_fire_0',
  'fx_fire_1',
  'fx_fire_2',
  'fx_breach',
  'fx_steam_0',
  'fx_steam_1',
  'fx_spark',
  'fx_muzzle',
  'fx_rally_reticle',
];

function main() {
  const frames = buildAllFrames();
  const { atlas, atlasWidth, atlasHeight, placed } = packAtlas(frames, 1024, 4);
  verifyAtlas(placed, atlasWidth, atlasHeight, EXPECTED_CONTRACT_FRAMES);

  // Preserve contract order in JSON & manifest
  const byName = new Map(placed.map((p) => [p.name, p]));
  const jsonFrames = {};
  for (const name of EXPECTED_CONTRACT_FRAMES) {
    const p = byName.get(name);
    jsonFrames[name] = {
      frame: { x: p.x, y: p.y, w: p.w, h: p.h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: p.w, h: p.h },
      sourceSize: { w: p.w, h: p.h },
      anchor: p.anchor,
    };
  }

  const spritesheetJson = {
    frames: jsonFrames,
    animations: {
      crew_conductor_walk: ['crew_conductor_walk_0', 'crew_conductor_walk_1'],
      crew_stoker_walk: ['crew_stoker_walk_0', 'crew_stoker_walk_1'],
      crew_gunner_walk: ['crew_gunner_walk_0', 'crew_gunner_walk_1'],
      crew_fixer_walk: ['crew_fixer_walk_0', 'crew_fixer_walk_1'],
      fx_fire: ['fx_fire_0', 'fx_fire_1', 'fx_fire_2'],
      fx_steam: ['fx_steam_0', 'fx_steam_1'],
    },
    meta: {
      app: 'ashline-build-atlas',
      version: '1.0.0',
      image: 'ashline-atlas.png',
      format: 'RGBA8888',
      size: { w: atlasWidth, h: atlasHeight },
      scale: '1',
    },
  };

  fs.mkdirSync(path.dirname(OUT_PNG), { recursive: true });
  fs.mkdirSync(path.dirname(OUT_MANIFEST), { recursive: true });

  const pngBuf = encodePng(atlasWidth, atlasHeight, atlas.data);
  fs.writeFileSync(OUT_PNG, pngBuf);
  fs.writeFileSync(OUT_JSON, `${JSON.stringify(spritesheetJson, null, 2)}\n`, 'utf8');

  const sizeEntries = EXPECTED_CONTRACT_FRAMES.map((name) => {
    const p = byName.get(name);
    return `  ${name}: { w: ${p.w}, h: ${p.h}, anchorX: ${p.anchor.x}, anchorY: ${p.anchor.y} },`;
  }).join('\n');

  const manifestTs = `// Auto-generated by scripts/build-atlas.mjs — do not edit by hand.

export const ATLAS_JSON_PATH = './art/ashline-atlas.json' as const;
export const ATLAS_IMAGE_PATH = './art/ashline-atlas.png' as const;

export const ATLAS_FRAMES = [
${EXPECTED_CONTRACT_FRAMES.map((n) => `  '${n}',`).join('\n')}
] as const;

export type AtlasFrameName = (typeof ATLAS_FRAMES)[number];

export interface AtlasFrameMetrics {
  readonly w: number;
  readonly h: number;
  readonly anchorX: number;
  readonly anchorY: number;
}

export const ATLAS_FRAME_METRICS: Readonly<Record<AtlasFrameName, AtlasFrameMetrics>> = {
${sizeEntries}
};
`;

  fs.writeFileSync(OUT_MANIFEST, manifestTs, 'utf8');

  console.log(
    `[build-atlas] OK: ${placed.length} frames packed into ${atlasWidth}x${atlasHeight} (${pngBuf.length} bytes PNG, 0 overlaps, 0 out-of-bounds)`,
  );
  console.log(`[build-atlas] Wrote ${path.relative(GAME_ROOT, OUT_PNG)}`);
  console.log(`[build-atlas] Wrote ${path.relative(GAME_ROOT, OUT_JSON)}`);
  console.log(`[build-atlas] Wrote ${path.relative(GAME_ROOT, OUT_MANIFEST)}`);
}

main();
