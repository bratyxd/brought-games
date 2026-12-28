#!/usr/bin/env node
/**
 * Deterministic, zero-dependency pixel-art atlas generator for Emberkeep.
 * Outputs:
 *   - public/art/emberkeep-atlas.png (256x256 RGBA PNG, Endesga 32 medieval palette)
 *   - public/art/emberkeep-atlas.json (PixiJS v8 Spritesheet JSON)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const GAME_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(GAME_ROOT, 'public', 'art');
const PNG_PATH = path.join(OUT_DIR, 'emberkeep-atlas.png');
const JSON_PATH = path.join(OUT_DIR, 'emberkeep-atlas.json');

const ATLAS_W = 256;
const ATLAS_H = 256;

// Strict Endesga 32 medieval subset from PLAN.md Section 5
function hex(str, a = 255) {
  const n = Number.parseInt(str.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
}

const PALETTE = {
  '.': [0, 0, 0, 0],
  // Stone / Outline / Steel
  k: hex('#181425'),
  n: hex('#262b44'),
  s: hex('#3a4466'),
  m: hex('#5a6988'),
  l: hex('#8b9bb4'),
  c: hex('#c0cbdc'),
  w: hex('#ffffff'),
  // Timber / Earth / Bone
  u: hex('#3e2731'),
  b: hex('#733e39'),
  o: hex('#b86f50'),
  t: hex('#e4a672'),
  e: hex('#ead4aa'),
  // Ember / Torch / Gold
  d: hex('#be4a2f'),
  f: hex('#f77622'),
  a: hex('#feae34'),
  y: hex('#fee761'),
  // Foliage / Moss
  q: hex('#193c3e'),
  g: hex('#265c42'),
  v: hex('#3e8948'),
  h: hex('#63c74d'),
  // Combat Signals
  r: hex('#a22633'),
  R: hex('#e43b44'),
  B: hex('#0099db'),
  C: hex('#2ce8f5'),
  p: hex('#68386c'),
  P: hex('#b55088'),
  // Translucent variants strictly using Endesga 32 RGB values (shadows & FX trails)
  _: hex('#181425', 105),
  W: hex('#ffffff', 215),
  S: hex('#c0cbdc', 135),
  T: hex('#2ce8f5', 145),
  U: hex('#0099db', 95),
  V: hex('#b55088', 130),
};

// ---------------------------------------------------------------------------
// Minimal zero-dependency RGBA PNG encoder (node:zlib)
// ---------------------------------------------------------------------------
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

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(rgba, width, height) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // no interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Sprite grid parser & atlas blitter
// ---------------------------------------------------------------------------
function parseGrid(name, rows, expectedW, expectedH) {
  if (rows.length !== expectedH) {
    throw new Error(`Sprite "${name}" height mismatch: got ${rows.length}, expected ${expectedH}`);
  }
  const buf = Buffer.alloc(expectedW * expectedH * 4);
  for (let y = 0; y < expectedH; y++) {
    const row = rows[y];
    if (row.length !== expectedW) {
      throw new Error(
        `Sprite "${name}" row ${y} width mismatch: got ${row.length}, expected ${expectedW}`,
      );
    }
    for (let x = 0; x < expectedW; x++) {
      const ch = row[x];
      const rgba = PALETTE[ch];
      if (!rgba) {
        throw new Error(`Sprite "${name}" unknown palette key "${ch}" at (${x}, ${y})`);
      }
      const idx = (y * expectedW + x) * 4;
      buf[idx] = rgba[0];
      buf[idx + 1] = rgba[1];
      buf[idx + 2] = rgba[2];
      buf[idx + 3] = rgba[3];
    }
  }
  return { w: expectedW, h: expectedH, buf };
}

function blit(atlas, atlasW, sprite, dx, dy, extrude = false) {
  const putPixel = (sx, sy, tx, ty) => {
    const sIdx = (sy * sprite.w + sx) * 4;
    const dIdx = (ty * atlasW + tx) * 4;
    atlas[dIdx] = sprite.buf[sIdx];
    atlas[dIdx + 1] = sprite.buf[sIdx + 1];
    atlas[dIdx + 2] = sprite.buf[sIdx + 2];
    atlas[dIdx + 3] = sprite.buf[sIdx + 3];
  };
  for (let y = 0; y < sprite.h; y++) {
    for (let x = 0; x < sprite.w; x++) {
      putPixel(x, y, dx + x, dy + y);
    }
  }
  if (extrude) {
    // Repeat 1px border into gutter so opaque tiles never show subpixel seams
    for (let x = 0; x < sprite.w; x++) {
      putPixel(x, 0, dx + x, dy - 1);
      putPixel(x, sprite.h - 1, dx + x, dy + sprite.h);
    }
    for (let y = 0; y < sprite.h; y++) {
      putPixel(0, y, dx - 1, dy + y);
      putPixel(sprite.w - 1, y, dx + sprite.w, dy + y);
    }
    putPixel(0, 0, dx - 1, dy - 1);
    putPixel(sprite.w - 1, 0, dx + sprite.w, dy - 1);
    putPixel(0, sprite.h - 1, dx - 1, dy + sprite.h);
    putPixel(sprite.w - 1, sprite.h - 1, dx + sprite.w, dy + sprite.h);
  }
}

// Helper for crisp procedural 24x24 pixel FX / 9-slice
function makeGrid(w, h, fn) {
  const rows = [];
  for (let y = 0; y < h; y++) {
    let line = '';
    for (let x = 0; x < w; x++) {
      line += fn(x, y);
    }
    rows.push(line);
  }
  return rows;
}

// ===========================================================================
// 1. TERRAIN TILES (18 x 16x16, opaque, low-contrast floors vs 3-tone solids)
// ===========================================================================
const TILES = {
  // Quiet warm-cool cobblestone courtyard (seamless 4-way)
  tile_village_cobble: [
    'nsmsnnsssssnmsnn',
    'smsssnsmsmsnsssn',
    'sssssnsssssnsssn',
    'sssssnsssssnsssn',
    'nnnnnnnnnnnnnnnn',
    'snmsnnsssmssnsmn',
    'snsssnsmssssnssn',
    'snsssnssssssnssn',
    'snsssnssssssnssn',
    'nnnnnnnnnnnnnnnn',
    'nssssnsmsnnssssn',
    'smsssnssssnsmssn',
    'sssssnssssnssssn',
    'sssssnssssnssssn',
    'nnnnnnnnnnnnnnnn',
    'nsssnssmsnnssssn',
  ],

  // Quiet warm worn dirt/flagstone village lane
  tile_village_path: [
    'ubbbbuubbbbbbubu',
    'bobbobbbbbobbobb',
    'bobbbbbbbobbbbbb',
    'bbbbuubbbbbbbuub',
    'bbubbbbbobbbubbb',
    'bbbbbobbbbbbbbbb',
    'ubbbbbbbbuubbbbb',
    'bbbobbbbbbbbbobb',
    'bbbbbbubbbbbbbbb',
    'buubbbbbbbobbbub',
    'bbbbobbbbbbbbbbb',
    'bbbbbbbbuubbbobb',
    'bbubbbbbbbbbbbbb',
    'bobbobbbbobbbbub',
    'bbbbbbbbbbbbbbbb',
    'uubbbubbbbbuubbb',
  ],

  // Sturdy 3-tone medieval village stone wall
  tile_village_wall: [
    'llllllllllllllll',
    'lmllmmllmllmmllm',
    'mmmmmmmmmmmmmmmm',
    'ssssssssssssssss',
    'knnnnnnnnnnnnnnk',
    'smmmmsknmmmmmsks',
    'smssssknmsssssks',
    'ssssssknssssssks',
    'knnnnnknnnnnnnnk',
    'skmmmmmmmsknmmms',
    'skmsssssssknmsss',
    'skssssssssknssss',
    'knnnnnnnnnknnnnk',
    'snnnnnnnnnnnnnns',
    'knnnnnnnnnnnnnnk',
    'kkkkkkkkkkkkkkkk',
  ],

  // Calm twilight pond / castle moat water (seamless flowing wave bands)
  tile_village_water: [
    'nnnnnssssnnnnnnn',
    'nnssssssBssnnnnn',
    'nnsnnnnnnnnnnqnn',
    'qqqqnnnnnnnnqqqq',
    'qqqnnnnnssssnqqq',
    'nnnnnnssssBssnnn',
    'nnnnnnnnnnnnnnnq',
    'qqnnnnnnqqqqnnqq',
    'nnssssnnnnnnqqqq',
    'nssssBssnnnnnnnn',
    'nnnnnnnnnnqnnnnn',
    'qqqqqnnnnqqqqqqn',
    'qqnnnnnnnnnnnssn',
    'nnnnnssssnnnssBs',
    'nnnnssBssnnnnnnn',
    'qqqqnnnnnnnnqqqq',
  ],

  // Quiet Ashen Woods forest grass
  tile_woods_grass: [
    'qqggggqqqggggqqq',
    'qggggggqggggggqq',
    'qggvgggqgggggggq',
    'qqggggqqqggggggq',
    'qqqqqqqqqqggvggq',
    'qggggqqqqqqggggq',
    'ggggggqqqqqqqqqq',
    'ggggggqgggggqqqq',
    'qggggqqggvgggqqq',
    'qqqqqqqggggggqqq',
    'qqgggqqqggggqqgg',
    'qggvggqqqqqqqggg',
    'qgggggqqggggqggg',
    'qqgggqqggggggqqq',
    'qqqqqqqggggggqqq',
    'qqggggqqqgggqqqq',
  ],

  // Forest dirt trail with mossy edges
  tile_woods_dirt: [
    'qqubbbbbbbbbubqq',
    'qubbbbobbbbbbbuq',
    'ubbobbbbbbbobbbu',
    'bbbbbbbuubbbbbbb',
    'bbobbbbbbbbbobbu',
    'bbbuubbbbbbbbbbb',
    'bbbbbbbbobbbbbbb',
    'ubbbbbbbbbbuubbu',
    'bbbobbbbbbbbbbbb',
    'bbbbbbubbbbbobbb',
    'bbuubbbbbbbbbbbu',
    'bbbbbbobbbuubbbb',
    'ubobbbbbbbbbbbbu',
    'qubbbbbuubbbobuq',
    'qqubbbbbbbbbbuqq',
    'qqquubbbbbbuuqqq',
  ],

  // Lush medieval dark pine/oak tree over forest floor
  tile_woods_tree: [
    'qqqqkkkkkkkqqqqq',
    'qqkkvhvvgggkqqqq',
    'qkvhhvvvgvvgkqqq',
    'kvhhvvvgvvvvgkqq',
    'kvvvggvvvvgggkqq',
    'kvhvvvgvvggqgkqq',
    'kvvvgggvvggqqkqq',
    'kggggvggggqqqkqq',
    'kggqgggggqqqqkqq',
    'qkqqggqqqqqqkqqq',
    'qqkqqqqqqqqkqqqq',
    'qqqkkkkkkkkqqqqq',
    'qqqqqkobukqqqqqq',
    'qqqqqkobukqqqqqq',
    'qggqkkouukkgqqqq',
    'qqggkkkkkkkggqqq',
  ],

  // Mossy weathered woodland stone ruin block
  tile_woods_ruin: [
    'qqkkklllllkkkqqq',
    'qklclmllmlgvvkqq',
    'klmlmssssmgvhvkq',
    'klmssssssmgvvgkq',
    'kmssssnnnnmggqkq',
    'kmnnnnmmmmnggkkq',
    'kmssmmmsmsngqskq',
    'ksssmskssskgsskq',
    'kssssskssskssskq',
    'knsnnnknsnknnskq',
    'ksmmmssknmmmsskq',
    'kssssssknssssskq',
    'knsssssknssssnkq',
    'knnnnnnknnnnnnkq',
    'qkkkkkkkkkkkkkqq',
    'qqggggqqqggggqqq',
  ],

  // Quiet Sunken Crypt slate flagstone
  tile_crypt_floor: [
    'knnnnnnnnnnnnnnk',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'nnnnnnnnnnnnnnnn',
    'nnnnnnnnnnnnnnnn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'knnnnnnnnnnnnnnk',
  ],

  // Cracked Sunken Crypt flagstone variant
  tile_crypt_cracked: [
    'knnnnnnnnnnnnnnk',
    'nssssssnnssssssn',
    'nsssssknnssssssn',
    'nsssmkknnssssssn',
    'nssssknnnssssssn',
    'nssskssnnssssssn',
    'nssssssnnssssssn',
    'nnnnnnnnnnnnnnnn',
    'nnnnnnnnnnnnnnnn',
    'nssssssnnssssssn',
    'nssssssnnssksssn',
    'nssssssnnssskmsn',
    'nssssssnnsssskkn',
    'nssssssnnssssssn',
    'nssssssnnssssssn',
    'knnnnnnnnnnnnnnk',
  ],

  // Heavy Gothic dungeon crypt wall
  tile_crypt_wall: [
    'mmmmmmmmmmmmmmmm',
    'mlmmmlmmmmmlmmml',
    'ssssssssssssssss',
    'knnnnnnnnnnnnnnk',
    'smmmmsknmmmmmsks',
    'smssssknmsssssks',
    'sssnssknsssnssks',
    'knnnnnknnnnnnnnk',
    'skmmmmmmmsknmmms',
    'skmsssssssknmsss',
    'sksssnssssknssns',
    'knnnnnnnnnknnnnk',
    'snnkkknnnnkkknns',
    'snnknknnnnknknns',
    'knnnnnnnnnnnnnnk',
    'kkkkkkkkkkkkkkkk',
  ],

  // Carved square stone crypt pillar over crypt floor
  tile_crypt_pillar: [
    'nnkkkkkkkkkkkknn',
    'nkcllllllllllckn',
    'nklmmmmmmmmmmlkn',
    'nklmssssssssmlkn',
    'nklmmmmmmmmmmlkn',
    'nnkkkkkkkkkkkknn',
    'nnklmsnsnsmslknn',
    'nnklmsnsnsmslknn',
    'nnklmsnsnsmslknn',
    'nnklmsnsnsmslknn',
    'nnklmsnsnsmslknn',
    'nnkkkkkkkkkkkknn',
    'nklmmmmmmmmmmlkn',
    'nksssssssssssskn',
    'nkkkkkkkkkkkkkkn',
    'nnkkkkkkkkkkkknn',
  ],

  // Deep obsidian Emberkeep Sanctum floor (quiet dark flagstones with subtle arcane inlay)
  tile_sanctum_floor: [
    'knnnnnnnnnnnnnnk',
    'nnsnnnnnnnnnnsnn',
    'nnssnnnnnnnnssnn',
    'nnnnnnnnnnnnnnnn',
    'nnnnnnnsnnnnnnnn',
    'nnnnnnsnsnnnnnnn',
    'nnnnnnnsnnnnnnnn',
    'nnnnnnnnnnnnnnnn',
    'knnnnnnnnnnnnnnk',
    'nnnnnnnnnnnnnnnn',
    'nnnnnnnnnnnsnnnn',
    'nnnnnnnnnnsnsnnn',
    'nnnnnnnnnnnsnnnn',
    'nnssnnnnnnnnssnn',
    'nnsnnnnnnnnnnsnn',
    'knnnnnnnnnnnnnnk',
  ],

  // Royal crimson & gold inlaid sanctum runner trim
  tile_sanctum_trim: [
    'nndarrrrrrrradnn',
    'nndarrrrrrrradnn',
    'nndarrruurrradnn',
    'nndarruuurrradnn',
    'nndarrrrrrrradnn',
    'nndarrrddrrradnn',
    'nndarrdaadaradnn',
    'nndarrdaadrradnn',
    'nndarrrddrrradnn',
    'nndarrrrrrrradnn',
    'nndarruuurrradnn',
    'nndarrruurrradnn',
    'nndarrrrrrrradnn',
    'nndarrrrrrrradnn',
    'nndarrrrrrrradnn',
    'nndarrrrrrrradnn',
  ],

  // Dread obsidian citadel sanctum wall with ember-arcane band
  tile_sanctum_wall: [
    'lmmklmmmmmmlkmml',
    'ssskssssssssksss',
    'knnnnnnnnnnnnnnk',
    'snnnssknnnssknns',
    'snnnssknnnssknns',
    'knnnnnknnnnnknnk',
    'kppPppkppPppkppk',
    'kdddddkdddddkddk',
    'knnnnnknnnnnknnk',
    'sknnsssnnknnnssk',
    'sknnsssnnknnnssk',
    'sknnnnnnnknnnnnk',
    'knnnnnnnnnnnnnnk',
    'knnnnnnnnnnnnnnk',
    'kkkkkkkkkkkkkkkk',
    'kkkkkkkkkkkkkkkk',
  ],

  // Locked Crypt Gate (heavy iron bars + gleaming golden padlock)
  tile_gate_locked: [
    'lmksssssssssskml',
    'mskkkkkkkkkkkksm',
    'msknklknklknknsm',
    'msknklknklknknsm',
    'msknklknklknknsm',
    'msknklkAAkknknsm'.replaceAll('A', 'a'),
    'mskkklayyalkkksm',
    'msklmlakkalmlksm',
    'mskkklayyalkkksm',
    'msknklkaalknknsm',
    'msknklknklknknsm',
    'msknklknklknknsm',
    'msknklknklknknsm',
    'mskkkkkkkkkkkksm',
    'nsnnnnnnnnnnnnsn',
    'knnnnnnnnnnnnnnk',
  ],

  // Unlocked Open Crypt Gate archway
  tile_gate_open: [
    'lmknnnnnnnnnnkml',
    'mskksssssssskksm',
    'msklsssssssslksm',
    'msklsssssssslksm',
    'msknssssssssnksm',
    'msklsssssssslksm',
    'msklsssssssslksm',
    'msknssssssssnksm',
    'msklsssssssslksm',
    'msklsssssssslksm',
    'msknssssssssnksm',
    'msklsssssssslksm',
    'msklsssssssslksm',
    'mskksssssssskksm',
    'nsnnnnnnnnnnnnsn',
    'knnnnnnnnnnnnnnk',
  ],

  // Sealed Sanctum Portcullis (spiked iron bars + glowing arcane violet lock chain)
  tile_portcullis_locked: [
    'kmksssssssssskmk',
    'knkkkkkkkkkkkknk',
    'knkmknkmknkmknnk',
    'knklknklknklknnk',
    'knkmknkmknkmknnk',
    'kppPppPPppPppPpk',
    'kkPwwPkkPwwPkkPk',
    'kppPppPPppPppPpk',
    'knkmknkmknkmknnk',
    'knklknklknklknnk',
    'knkmknkmknkmknnk',
    'knklknklknklknnk',
    'knkmknkmknkmknnk',
    'knkkknkkknkkknnk',
    'nnkssnkssnkssnnn',
    'knnnnnnnnnnnnnnk',
  ],
};

// ===========================================================================
// 2. PROPS (10 x 16x16, transparent edges + grounded shadow)
// ===========================================================================
const PROPS = {
  // Ember Shrine frame 0 (warm flame + cyan ward pedestal)
  prop_shrine_0: [
    '.......f........',
    '......fyf.......',
    '.....dfyfd......',
    '.....fayaf......',
    '....dfaywfd.....',
    '....dfyyafd.....',
    '.....dffdf......',
    '....kdddddk.....',
    '...kclllllck....',
    '..kclmmmmmlck...',
    '..kmssCCCssmk...',
    '..kmssB.Bssmk...',
    '..ksssmmmsssk...',
    '.kclmmmmmmmlck..',
    '.ksssssssssssk..',
    '._kkkkkkkkkkk_..',
  ],

  // Ember Shrine frame 1 (flickering flame + shimmering cyan rune)
  prop_shrine_1: [
    '........y.......',
    '......dfy.......',
    '.....dfyyf......',
    '....dfayafd.....',
    '....faywyaf.....',
    '.....fayafd.....',
    '.....dffdf......',
    '....kdddddk.....',
    '...kclllllck....',
    '..kclmmmmmlck...',
    '..kmssBBBssmk...',
    '..kmssC.Cssmk...',
    '..ksssmmmsssk...',
    '.kclmmmmmmmlck..',
    '.ksssssssssssk..',
    '._kkkkkkkkkkk_..',
  ],

  // Blacksmith Forge Anvil on sturdy oak block with glowing ingot
  prop_anvil: [
    '................',
    '................',
    '......kkffk.....',
    '.....kfyyafk....',
    '.kkkkkkkkkkkkk..',
    'kclwwccccccccmk.',
    'kkllmmmmmmmmmmk.',
    '..kkkmmmmmmmkk..',
    '....ksmmmmsk....',
    '...ksmmmmmmsk...',
    '..kkkkkkkkkkkk..',
    '..kboobbbobouk..',
    '..kboobbbobouk..',
    '..kbbubbbubbuk..',
    '..kbuuuuuuuubk..',
    '._kkkkkkkkkkkk_.',
  ],

  // Blazing floor brazier frame 0
  prop_brazier_0: [
    '.......y........',
    '......fyf.......',
    '.....dfafd......',
    '....dfayafd.....',
    '....faywyaf.....',
    '.....fayaf......',
    '...kkdfdfdkk....',
    '..kclmmmmmlck...',
    '..ksmmmmmmsmk...',
    '...ksssssssk....',
    '....ksmmmsmk....',
    '....kskkksk.....',
    '...ksk...ksk....',
    '...kk.....kk....',
    '..__.......__...',
    '................',
  ],

  // Blazing floor brazier frame 1
  prop_brazier_1: [
    '........f.......',
    '.....f.fyf......',
    '.....dfyyfd.....',
    '....faywyaf.....',
    '.....fayafd.....',
    '....dfayafd.....',
    '...kkdfdfdkk....',
    '..kclmmmmmlck...',
    '..ksmmmmmmsmk...',
    '...ksssssssk....',
    '....ksmmmsmk....',
    '....kskkksk.....',
    '...ksk...ksk....',
    '...kk.....kk....',
    '..__.......__...',
    '................',
  ],

  // Closed medieval wooden treasure chest with iron bands & gold lock
  prop_chest_closed: [
    '................',
    '................',
    '................',
    '...kkkkkkkkkk...',
    '..kcttttttllck..',
    '.kcltoooootmlck.',
    '.kmsooooooosmmk.',
    '.kmmbbbbbbbmmmk.',
    '.kkkkkkyykkkkkk.',
    '.ksmbbayyabbmsk.',
    '.ksmbbbaabbbmsk.',
    '.ksmbbbbbbbbmsk.',
    '.kssuuuuuuuussk.',
    '..kkkkkkkkkkkk..',
    '..____________..',
    '................',
  ],

  // Opened treasure chest (lid raised behind, dark empty interior)
  prop_chest_open: [
    '................',
    '...kkkkkkkkkk...',
    '..kcloooooolck..',
    '.kcmboooooobmck.',
    '.ksmbuuuuuubmsk.',
    '.kkkkkkkkkkkkkk.',
    '.kskkkkkkkkkksk.',
    '.ksukkkkkkkkusk.',
    '.ksmkkkkkkkkmsk.',
    '.ksmbbbaabbbmsk.',
    '.ksmbbbbbbbbmsk.',
    '.ksmbbbbbbbbmsk.',
    '.kssuuuuuuuussk.',
    '..kkkkkkkkkkkk..',
    '..____________..',
    '................',
  ],

  // Ornate Relic Chest holding the Crypt Key (royal plum + gold trim + cyan crest)
  prop_key_chest_closed: [
    '................',
    '................',
    '..kkkkkkkkkkkk..',
    '.kayyppppppyyak.',
    'kaywPppPPppPwyak',
    'kayppppppppppyak',
    'kaayyyyyyyyyyaak',
    'kappppkCCkppppak',
    'kayyppkCwkpptyak'.replace('t', 'y'),
    'kaapppkCCkpppaak',
    'kappppkaakppppak',
    'kayppppppppppykk',
    'kdaaaaaaaaaaaadk',
    '.kkkkkkkkkkkkkk.',
    '.______________. ',
    '................',
  ].map((r) => r.slice(0, 16)),

  // Wooden village signpost
  prop_signpost: [
    '................',
    '......kkkk......',
    '..kkkkkkkkkkkk..',
    '.kttttttttttobk.',
    '.ktoouuouuooobk.',
    '.ktooooooooobbk.',
    '.ktoououuoubbbk.',
    '.kbbbbbbbbbbbbk.',
    '..kkkkkkkkkkkk..',
    '......kobk......',
    '......kobk......',
    '......kbuk......',
    '.....gkbukg.....',
    '....gvkbbkvg....',
    '...._qkkkkq_....',
    '................',
  ],

  // Stone dungeon stairs ascending north
  prop_stairs_up: [
    'kkkkkkkkkkkkkkkk',
    'kclnnnnnnnnnnlck',
    'klmkkkkkkkkkkmlk',
    'klmccccccccmmlsk',
    'klmssssssssmmlsk',
    'klmkkkkkkkkmmlsk',
    'klmllllllllmmlsk',
    'klmssssssssmmlsk',
    'klmkkkkkkkkmmlsk',
    'klmllllllllmmlsk',
    'klmssssssssmmlsk',
    'klmkkkkkkkkmmlsk',
    'klmllllllllmmlsk',
    'klmssssssssmmlsk',
    'kssnnnnnnnnnnssk',
    'kkkkkkkkkkkkkkkk',
  ],
};

// ===========================================================================
// 3. KNIGHT (7 x 16x16) + COMBAT FX (2 x 24x24)
// ===========================================================================
const KNIGHT = {
  // Knight facing down (South), stride 0 — gleaming T-visor steel helm + crimson tabard
  knight_down_0: [
    '......kRRk......',
    '.....kRRRRk.....',
    '....kclwwlck....',
    '...kclcccclck...',
    '...klkkkkkklk...',
    '...klmkkskmlk...',
    '...ksmmmmmmsk...',
    '..kclmRRRRmlck..',
    '.kclmmRyyRmmlck.',
    '.ksmmRRaaRRmmsk.',
    '.kskmRRrrRRmksk.',
    '..kk.kRrrRk.kck.',
    '....ksmkkmsk.k..',
    '....ksmk.ksk....',
    '....kkk__kkk....',
    '.....______.....',
  ],

  // Knight facing down (South), stride 1
  knight_down_1: [
    '.....kRRk.......',
    '.....kRRRRk.....',
    '....kclwwlck....',
    '...kclcccclck...',
    '...klkkkkkklk...',
    '...klmkkskmlk...',
    '...ksmmmmmmsk...',
    '..kclmRRRRmlck..',
    '.kclmmRyyRmmlck.',
    '.ksmmRRaaRRmmsk.',
    '.kskmRRrrRRmksk.',
    '..kk.kRrrRk.kck.',
    '....ksmkkmsk....',
    '....ksk.kmsk....',
    '....kkk__kkk....',
    '.....______.....',
  ],

  // Knight facing up (North), stride 0
  knight_up_0: [
    '......kRRk......',
    '.....kRRRRk.....',
    '....kclwwlck....',
    '...kclcccclck...',
    '...klmmmmmmlk...',
    '...ksmmmmmmsk...',
    '..kclRRRRRRlck..',
    '.kclmRRRRRRmlck.',
    '.ksmRRRrRRRRmsk.',
    '.kskRRRrRRRRksk.',
    '..kkRRrrRRRRkk..',
    '...kRRrrRRRRk...',
    '...krrrrrrrrk...',
    '....ksmkksk.....',
    '....kkk__kk.....',
    '.....______.....',
  ],

  // Knight facing up (North), stride 1
  knight_up_1: [
    '.......kRRk.....',
    '.....kRRRRk.....',
    '....kclwwlck....',
    '...kclcccclck...',
    '...klmmmmmmlk...',
    '...ksmmmmmmsk...',
    '..kclRRRRRRlck..',
    '.kclmRRRRRRmlck.',
    '.ksmRRRRrRRRmsk.',
    '.kskRRRRrRRRksk.',
    '..kkRRRRrrRRkk..',
    '...kRRRRrrRRk...',
    '...krrrrrrrrk...',
    '.....kskkmsk....',
    '.....kk__kkk....',
    '.....______.....',
  ],

  // Knight facing RIGHT (+X), stride 0
  knight_side_0: [
    '....kRRk........',
    '...krrRRk.......',
    '....kclwwlk.....',
    '...kclcccclk....',
    '...klmmkkkkk....',
    '...ksmmcllsk....',
    '...ksmmmmmk.....',
    '..krrclRRlck....',
    '.krrRclRRayk....',
    '.krRRsmRRrkkc...',
    '.krRRkRRRrkcl...',
    '..krkkRRRRkck...',
    '...kksmkksmk....',
    '...ksmk..ksmk...',
    '...kkk____kkk...',
    '....________....',
  ],

  // Knight facing RIGHT (+X), stride 1
  knight_side_1: [
    '...kRRk.........',
    '...krrRRk.......',
    '....kclwwlk.....',
    '...kclcccclk....',
    '...klmmkkkkk....',
    '...ksmmcllsk....',
    '...ksmmmmmk.....',
    '..krrclRRlck....',
    '.krrRclRRayk....',
    '.krRRsmRRrkk....',
    '.krRRkRRRrkck...',
    '..krkkRRRRkcl...',
    '....kksmmskk....',
    '.....ksmmsk.....',
    '...._kkkkkk_....',
    '....________....',
  ],

  // Held medieval heater shield overlay (symmetric crimson & gold cross)
  knight_shield: [
    '................',
    '................',
    '...kkkkkkkkkk...',
    '..kcwwccccclmk..',
    '..kclRRyyRRlmk..',
    '..kclRRaaRRlmk..',
    '..kclRyyyyRlmk..',
    '..kclRaaaaRlmk..',
    '..kclrrarrlmk...'.replace('...', 'k..'),
    '...kclrrarlmk...',
    '...ksmrrarmsk...',
    '....ksmrrmsk....',
    '.....ksmmsk.....',
    '......kmmk......',
    '.......kk.......',
    '................',
  ],
};
KNIGHT.knight_shield[8] = '..kclrrddrrlmk..';
KNIGHT.knight_shield[9] = '...kclraarlmk...';
KNIGHT.knight_shield[10] = '...ksmrddrmsk...';

// Procedural 24x24 FX sprites (crisp pixel craft, exact Endesga 32 palette)
const FX_SLASH_ARC = makeGrid(24, 24, (x, y) => {
  const cx = 10.5;
  const cy = 11.5;
  const dx = x - cx;
  const dy = y - cy;
  const r = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx); // 0 = RIGHT (+X)
  const maxAngle = 1.28; // ~73 deg each side (~146 deg bold sweep)
  if (Math.abs(angle) > maxAngle) return '.';
  const t = 1 - Math.abs(angle) / maxAngle; // 1 at center, 0 at tips
  const outer = 11.6;
  const thickness = 1.6 + t * 5.2;
  const inner = outer - thickness;
  if (r > outer || r < inner) return '.';
  const frac = (r - inner) / Math.max(0.01, outer - inner); // 1 = leading outer edge
  if (frac > 0.7 && t > 0.12) return 'w';
  if (frac > 0.45) return 'c';
  if (frac > 0.22) return 'W';
  return 'S';
});

const FX_PARRY_RING = makeGrid(24, 24, (x, y) => {
  const cx = 11.5;
  const cy = 11.5;
  const dx = x - cx;
  const dy = y - cy;
  const r = Math.hypot(dx, dy);
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  // Crisp cardinal diamond sparkles on N, S, E, W
  if ((adx <= 0.6 && ady >= 6.5 && ady <= 11.2) || (ady <= 0.6 && adx >= 6.5 && adx <= 11.2)) {
    return r > 9.8 ? 'C' : 'w';
  }
  if (r >= 8.2 && r <= 9.6) return 'w';
  if (r >= 7.0 && r <= 10.6) return 'C';
  if (r >= 6.0 && r <= 11.3) return 'T';
  if (r >= 5.2 && r <= 11.8) return 'U';
  return '.';
});

// ===========================================================================
// 4. ENEMIES (8 x 16x16 — 4 archetypes x 2 distinct frames)
// ===========================================================================
const ENEMIES = {
  // Goblin Raider (hunched emerald raider with wide pointed ears & curved dagger)
  goblin_0: [
    '................',
    '.....kkkkkk.....',
    '.kkkvhhvvggkkk..',
    'kvhhvvvgvvvgvgk.',
    '.kkvkykvvkkyvkk.',
    '...kvvvggvvvk...',
    '....kggkegvk..k.',
    '...kboobbbok.kck',
    '..kbobboobbokclk',
    '..kbuubbbuubkclk',
    '..kskbuuuubkskk.',
    '...kkbuuuubk....',
    '....kgvkkvgk....',
    '....kgk..kgk....',
    '....kk____kk....',
    '.....______.....',
  ],

  goblin_1: [
    '................',
    '................',
    '.....kkkkkk...k.',
    '.kkkvhhvvggkk.ck',
    'kvhhvvvgvvvgkclk',
    '.kkvkykvvkkykclk',
    '...kvvvggvvvksk.',
    '....kggkegvk....',
    '...kboobbbok....',
    '..kbobboobbok...',
    '..kbuubbbuubk...',
    '..kskbuuuubkk...',
    '....kgvkkvgk....',
    '.....kgkkgk.....',
    '...._kkkkkk_....',
    '.....______.....',
  ],

  // Bone Archer (hooded forest skeletal marksman with unmistakable two-eyed skull & recurve bow)
  archer_0: [
    '...kkkkkkkk.....',
    '..kgvvvvvvgk....',
    '.kgkewwwwkggk.k.',
    '.kgkwkewkwkgeok.',
    '.kgkeekkeekge.ok',
    '..kggkkkkggkekck',
    '.kgqggggggqke.ok',
    '.kqqgobogqqkeok.',
    '.kqqgbbbgqqk.kk.',
    '..kqgbbbgqk.....',
    '..kqqgggqqk.....',
    '...kqqgqqk......',
    '...kekkkek......',
    '...kuk.kuk......',
    '...kk___kk......',
    '...._____.......',
  ],

  archer_1: [
    '...kkkkkkkk.....',
    '..kgvvvvvvgk.kk.',
    '.kgkewwwwkggkok.',
    '.kgkwkewkwkge.ok',
    '.kgkeekkeekgekck',
    '..kggkkkkggge.ok',
    '.kgqggggggqkeok.',
    '.kqqgobogqqk.kk.',
    '.kqqgbbbgqqk....',
    '..kqgbbbgqk.....',
    '..kqqgggqqk.....',
    '...kqqgqqk......',
    '...kekkkek......',
    '....kukkuk......',
    '..._kkkkk_......',
    '...._____.......',
  ],

  // Crypt Skeleton (stark ivory skull & ribcage, buckler & notched sword)
  skeleton_0: [
    '.............k..',
    '....kkkkkk..kck.',
    '...kewwwwek.klk.',
    '...kwkewkwk.klk.',
    '...keekkeek.kmk.',
    '....kekenk.kllk.',
    '...kkkttk...ksk.',
    '..klmkeekkmk.k..',
    '.klmsktkksmk....',
    '.klmskeeksmk....',
    '..kmkkrRkkmk....',
    '...kkrrrrkk.....',
    '....kekkkek.....',
    '....kek.kek.....',
    '....kk___kk.....',
    '....._____......',
  ],

  skeleton_1: [
    '................',
    '....kkkkkk...k..',
    '...kewwwwek.kck.',
    '...kwkewkwk.klk.',
    '...keekkeek.klk.',
    '....kekenk..kmk.',
    '...kkkttk..kllk.',
    '..klmkeekkmkksk.',
    '.klmsktkksmk....',
    '.klmskeeksmk....',
    '..kmkkrRkkmk....',
    '...kkrrrrkk.....',
    '....kekkkek.....',
    '.....kekkek.....',
    '...._kkkkk_.....',
    '....._____......',
  ],

  // Crypt Sentinel (massive horned dark-iron armored juggernaut with crescent battle-axe & ember eyes)
  sentinel_0: [
    '..kk.....kk.kkk.',
    '.kclkk.kklckwclk',
    '.ksmcllclmskwcl.',
    '..ksmmmmmskkclmk',
    '..kskRkkRkskkmmk',
    '..ksmmmmmsk..ksk',
    '.kclmsmsmlck.ksk',
    'kclmsmaasmlckksk',
    'ksmmsmssmssscksk',
    'ksmmkdaadkmkkksk',
    'kslmksssskmk.ksk',
    '.kmkksmmmskk.kk.',
    '..kkksmkksmk....',
    '...ksmk..ksmk...',
    '...kkk____kkk...',
    '...__________...',
  ],

  sentinel_1: [
    '..kk.....kk..kkk',
    '.kclkk.kklckwclk',
    '.ksmcllclmskwcl.',
    '..ksmmmmmskkclmk',
    '..kskfkkfkskkmmk',
    '..ksmmmmmsk..ksk',
    '.kclmsmsmlck.ksk',
    'kclmsmaasmlckksk',
    'ksmmsmssmssscksk',
    'ksmmkdaadkmkkksk',
    'kslmksssskmk.ksk',
    '.kmkksmmmskk....',
    '...kksmmmsk.....',
    '....ksmksmk.....',
    '..._kkkkkkk_....',
    '...__________...',
  ],
};

// ===========================================================================
// 5. DARK WARDEN BOSS (4 x 32x32 at strict 1:1 art-pixel density!)
//    Regal horned gothic dreadlord knight: spiked pauldrons, tapered plate,
//    flowing tattered plum-crimson mantle, and broad gleaming greatsword.
// ===========================================================================
const WARDEN_P1_BASE = [
  '............k..k..k.........kk..',
  '.......kk..klkkckklk..kk...kclk.',
  '......kclk.kclwwlclckklck.kwclmk',
  '.....kslmkkclmmmmmlckmlsk.kwclmk',
  '.....ksmmclmmmmmmmmlcmmsk.kwclmk',
  '......ksmmssssssssssmmsk..kwclmk',
  '.......ksksskkkkkkssksk...kwclmk',
  '.......kskkffkkkkffkksk...kwclmk',
  '.......ksksskkkkkkssksk...kwclmk',
  '........kkssmmmmmmsskk....kwclmk',
  '....kkk..kclmllllmlck..kk.kwclmk',
  '...kclmkkclmmmmmmmmlckklmkkwclmk',
  '..kclmmammmmmssssmmmmmammlkwclmk',
  '.kclmmmmmmsssmsssmsssmmmmmlkclmk',
  '.ksmmmmmsssmmmyymmmsssmmmmskclmk',
  '..kssmmssmmmsmaamsmmmssmmsskclmk',
  '..kppkssmmmsmmaamssmmmskppk.clmk'.replace('.clmk', 'kclmk'),
  '.kpppk.ksmmmssmmssmmmsk.kppkclmk',
  '.kprpk.kssmmmssssmmmssk.kppkclmk',
  '.kprpk..ksmmkaaaakmmsk..kpayyyak',
  '.krrpk..ksmkkryyrkkmk...kkayyyak',
  '.krrpk..ksmmkrRRrkmmk...kclkkayk',
  '.krppk..ksmssrrrrssmk...ksmmksk.',
  '.krppk..ksmmkrrrrkmmk...ksmmksk.',
  '.krrpk..kclmkrrrrkmck....kk.kak.',
  '..krpk..ksmmk.rr.ksmk.......kkk.',
  '..kppk..ksmmk....ksmk...........',
  '...kk...ksmmk....ksmk...........',
  '.......kclmmk....kmmlk..........',
  '.......ksmmmk....kmmmk..........',
  '.......kkkkkk____kkkkk..........',
  '......________________..........',
];

function cloneRows(rows) {
  return rows.map((r) => r.split(''));
}

function toStrings(grid) {
  return grid.map((r) => r.join(''));
}

// Phase 1 Frame 0: base dreadlord stance
const WARDEN_P1_0 = WARDEN_P1_BASE.slice();

// Phase 1 Frame 1: subtle breathing heave (eyes flare yellow, cape billows, sword gleams)
const WARDEN_P1_1 = (() => {
  const g = cloneRows(WARDEN_P1_BASE);
  // Eyes flare brighter yellow-orange
  g[7][11] = 'y';
  g[7][12] = 'f';
  g[7][17] = 'f';
  g[7][18] = 'y';
  // Subtle billowing cloak shift on left
  for (let y = 17; y <= 25; y++) {
    g[y][0] = y % 2 === 0 ? 'k' : '.';
    if (y >= 18 && y <= 24) g[y][1] = 'p';
  }
  // Tabard hem sways 1px right
  g[25][14] = 'r';
  g[25][15] = 'R';
  // Greatsword sheen sweeps higher along the blade
  g[3][27] = 'w';
  g[4][27] = 'w';
  g[5][27] = 'w';
  g[6][27] = 'c';
  g[7][27] = 'c';
  return toStrings(g);
})();

// Phase 2 Frame 0: Awakened Arcane Fury (blazing violet-magenta runes & ignited greatsword!)
const WARDEN_P2_0 = (() => {
  const g = cloneRows(WARDEN_P1_BASE);
  // Ignite crown spires & sweeping horns with arcane magenta-white
  g[0][12] = 'P';
  g[0][15] = 'w';
  g[0][18] = 'P';
  g[1][7] = 'P';
  g[1][23] = 'P';
  g[2][7] = 'w';
  g[2][22] = 'w';
  // Eyes blaze vivid magenta-white
  g[7][10] = 'P';
  g[7][11] = 'w';
  g[7][12] = 'P';
  g[7][17] = 'P';
  g[7][18] = 'w';
  g[7][19] = 'P';
  // Breastplate emblem erupts with arcane magenta-white light
  g[14][13] = 'P';
  g[14][14] = 'w';
  g[14][15] = 'w';
  g[14][16] = 'P';
  g[15][14] = 'P';
  g[15][15] = 'w';
  g[16][14] = 'P';
  g[16][15] = 'P';
  // Pauldron studs glow violet
  g[12][6] = 'P';
  g[12][22] = 'P';
  // Tabard shifts to arcane magenta glow along royal clasp
  g[20][13] = 'P';
  g[20][14] = 'w';
  g[20][15] = 'w';
  g[20][16] = 'P';
  // Ignite broad greatsword blade in raging arcane violet-white fire!
  for (let y = 1; y <= 18; y++) {
    g[y][26] = y % 2 === 0 ? 'P' : 'p';
    g[y][27] = y <= 6 || y % 3 === 0 ? 'w' : 'P';
    g[y][28] = y % 2 === 1 ? 'w' : 'P';
    g[y][29] = y % 2 === 0 ? 'P' : 'p';
    g[y][30] = y % 3 === 0 ? 'w' : 'P';
    g[y][31] = y % 2 === 0 ? 'V' : '.';
  }
  g[0][28] = 'w';
  g[0][29] = 'P';
  // Floating arcane wisps crackling around shoulders & cloak
  g[6][3] = 'P';
  g[7][2] = 'w';
  g[8][1] = 'V';
  g[15][0] = 'P';
  g[16][0] = 'V';
  g[23][0] = 'P';
  g[24][0] = 'V';
  return toStrings(g);
})();

// Phase 2 Frame 1: Crackling surge alternation
const WARDEN_P2_1 = (() => {
  const g = cloneRows(WARDEN_P2_0);
  // Alternate greatsword flame edge
  for (let y = 1; y <= 18; y++) {
    g[y][27] = y % 2 === 0 ? 'w' : 'P';
    g[y][28] = y % 2 === 1 ? 'P' : 'w';
    g[y][30] = y % 2 === 1 ? 'w' : 'P';
    g[y][31] = y % 2 === 1 ? 'V' : '.';
  }
  // Shift wisps upward
  g[6][3] = '.';
  g[7][2] = '.';
  g[8][1] = '.';
  g[4][3] = 'w';
  g[5][2] = 'P';
  g[13][0] = 'w';
  g[14][0] = 'P';
  g[15][0] = '.';
  g[21][0] = 'P';
  g[22][0] = 'w';
  g[23][0] = '.';
  // Crown sparks flare
  g[0][11] = 'V';
  g[0][15] = 'P';
  g[0][19] = 'V';
  return toStrings(g);
})();

const BOSS = {
  warden_p1_0: WARDEN_P1_0,
  warden_p1_1: WARDEN_P1_1,
  warden_p2_0: WARDEN_P2_0,
  warden_p2_1: WARDEN_P2_1,
};

// ===========================================================================
// 6. PROJECTILES, ICONS, PARTICLE & 9-SLICE UI (10 frames)
// ===========================================================================
const PROJ_ARROW = [
  '..........kk....',
  '.kkk......klk...',
  'kRwek....klcwk..',
  'kkRkkkkkkkkclwk.',
  'kkRtttttttocllk.',
  'kRwek....klcmk..',
  '.kkk......klk...',
  '..........kk....',
];

const PROJ_SHADOW_BOLT = [
  '....V..V....',
  '...VpPPpV...',
  '..VpPPPPpV..',
  '.VpPPwwPPpV.',
  'VpPPwwwwPPpV',
  'VpPwwwwwwPpV',
  'VpPwwwwwwPpV',
  'VpPPwwwwPPpV',
  '.VpPPwwPPpV.',
  '..VpPPPPpV..',
  '...VpPPpV...',
  '....V..V....',
];

const ICONS = {
  // Faceted ruby heart icon
  icon_heart: [
    '................',
    '..kkkk....kkkk..',
    '.kRRRRk..kRRRRk.',
    'kRwwRRRk.kRRRRrk',
    'kRwRRRRkkRRRRrrk',
    'kRRRRRRRRRRRRrrk',
    'kRRRRRRRRRRRRrrk',
    'kRRRRRRRRRRRrrrk',
    '.kRRRRRRRRRRrrk.',
    '..kRRRRRRRRrrk..',
    '...kRRRRRRrrk...',
    '....kRRRRrrk....',
    '.....kRRrrk.....',
    '......krrk......',
    '.......kk.......',
    '................',
  ],

  // Embossed gleaming gold coin icon
  icon_gold: [
    '................',
    '....kkkkkkkk....',
    '...kayyyyyyak...',
    '..kaywyyyyyaak..',
    '.kaywyaaaayyaak.',
    '.kayyadydyaydak.',
    '.kayyadyyyaydak.',
    '.kayyadyyyaydak.',
    '.kayyadydyaydak.',
    '.kayyaddddaydak.',
    '.kaayyaaaayddak.',
    '..kaayyyyyddak..',
    '...kaddddddak...',
    '....kkkkkkkk....',
    '................',
    '................',
  ],

  // Alchemist ruby healing potion flask
  icon_potion: [
    '................',
    '......kkkk......',
    '.....ktoobk.....',
    '.....ktobbk.....',
    '....kclllcmk....',
    '.....kclcmk.....',
    '....kclllcmk....',
    '...kcwRRRRrmk...',
    '..kcwRRRRRRrmk..',
    '..kcwRffRRRrrk..',
    '..kclRRRRRRrrk..',
    '..kcmRRRRRRrrk..',
    '...ksmrrrrrmk...',
    '....kssssssk....',
    '.....kkkkkk.....',
    '................',
  ],

  // Ornate golden Crypt Key icon
  icon_key: [
    '................',
    '................',
    '................',
    '..kkkkk.........',
    '.kayyyak........',
    'kaywCwyak.......',
    'kayCkCyakkkkkkk.',
    'kaywCwyayyyyyywk',
    '.kayyyakaaaaaadk',
    '..kkkkk...kaakak',
    '..........kaakak',
    '..........kddkdk',
    '..........kkkkkk',
    '................',
    '................',
    '................',
  ],

  // Heroic diagonal medieval broadsword icon
  icon_sword: [
    '................',
    '............kkk.',
    '...........kwclk',
    '..........kwclmk',
    '.........kwclmk.',
    '........kwclmk..',
    '.......kwclmk...',
    '...kk.kwclmk....',
    '..kaykwclmk.....',
    '...kayylmk......',
    '...kboayyk......',
    '..kbobk.kayk....',
    '.kaybk...kk.....',
    '.kddk...........',
    '..kk............',
    '................',
  ],

  // Medieval heater shield icon (symmetric steel rim + crimson heraldry + golden cross)
  icon_shield: [
    '................',
    '..kkkkkkkkkkkk..',
    '.kcwwccccccclmk.',
    '.kclRRRyyRRRlmk.',
    '.kclRRRaaRRRlmk.',
    '.kclRyyyyyyRlmk.',
    '.kclRaaaaaaRlmk.',
    '.kclrrrddrrrlmk.',
    '..kclrrddrrlmk..',
    '..ksmrraarrmsk..',
    '...ksmrddrmsk...',
    '....ksmrrmsk....',
    '.....ksmmsk.....',
    '......kmmk......',
    '.......kk.......',
    '................',
  ],
};

// Fix row 3 of icon_heart to remove the accidental single dot gap inside the heart cleft
ICONS.icon_heart[3] = 'kRwwRRRRkRRRRrrk';

const PARTICLE_PIXEL = ['wwww', 'wwww', 'wwww', 'wwww'];

// 24x24 medieval stone-and-iron 9-slice panel (safe for 6px or 8px corner slices!)
const UI_PANEL_9SLICE = makeGrid(24, 24, (x, y) => {
  // Cut 1px outer corners for authentic beveled medieval plaque look
  const isOuterCorner = (x === 0 || x === 23) && (y === 0 || y === 23);
  if (isOuterCorner) return '.';

  // Outer 1px crisp dark ink border
  if (x === 0 || x === 23 || y === 0 || y === 23) return 'k';
  if ((x === 1 || x === 22) && (y === 1 || y === 22)) return 'k';

  // Ornate gold corner studs strictly within 5x5 corners (x <= 4 || x >= 19) && (y <= 4 || y >= 19)
  const inCornerX = x <= 4 || x >= 19;
  const inCornerY = y <= 4 || y >= 19;
  if (inCornerX && inCornerY) {
    if ((x === 2 || x === 21) && (y === 2 || y === 21)) return 'y';
    if ((x === 3 || x === 20) && (y === 2 || y === 21)) return 'a';
    if ((x === 2 || x === 21) && (y === 3 || y === 20)) return 'a';
    if ((x === 3 || x === 20) && (y === 3 || y === 20)) return 'd';
    if (x === 4 || x === 19 || y === 4 || y === 19) return 'k';
    return x < 12 && y < 12 ? 'l' : 'm';
  }

  // Straight stretch-safe top/bottom/left/right iron-stone borders
  if (y === 1) return 'l';
  if (y === 2) return 'm';
  if (y === 3) return 's';
  if (y === 22) return 'n';
  if (y === 21) return 's';
  if (y === 20) return 'm';

  if (x === 1) return 'l';
  if (x === 2) return 'm';
  if (x === 3) return 's';
  if (x === 22) return 'n';
  if (x === 21) return 's';
  if (x === 20) return 'm';

  // Inner 1px recessed ink border at x/y === 4 or 19
  if (x === 4 || x === 19 || y === 4 || y === 19) return 'k';

  // Calm solid dark slate interior for maximum text & icon readability
  return 'n';
});

// ===========================================================================
// Assemble atlas & validate every frame
// ===========================================================================
const EXPECTED_FRAME_NAMES = [
  // Terrain Tiles (18)
  'tile_village_cobble',
  'tile_village_path',
  'tile_village_wall',
  'tile_village_water',
  'tile_woods_grass',
  'tile_woods_dirt',
  'tile_woods_tree',
  'tile_woods_ruin',
  'tile_crypt_floor',
  'tile_crypt_cracked',
  'tile_crypt_wall',
  'tile_crypt_pillar',
  'tile_sanctum_floor',
  'tile_sanctum_trim',
  'tile_sanctum_wall',
  'tile_gate_locked',
  'tile_gate_open',
  'tile_portcullis_locked',
  // Props (10)
  'prop_shrine_0',
  'prop_shrine_1',
  'prop_anvil',
  'prop_brazier_0',
  'prop_brazier_1',
  'prop_chest_closed',
  'prop_chest_open',
  'prop_key_chest_closed',
  'prop_signpost',
  'prop_stairs_up',
  // Knight & Combat FX (9)
  'knight_down_0',
  'knight_down_1',
  'knight_up_0',
  'knight_up_1',
  'knight_side_0',
  'knight_side_1',
  'knight_shield',
  'fx_slash_arc',
  'fx_parry_ring',
  // Enemies (8)
  'goblin_0',
  'goblin_1',
  'archer_0',
  'archer_1',
  'skeleton_0',
  'skeleton_1',
  'sentinel_0',
  'sentinel_1',
  // Boss (4)
  'warden_p1_0',
  'warden_p1_1',
  'warden_p2_0',
  'warden_p2_1',
  // Projectiles, Icons, Particle & 9-Slice (10)
  'proj_arrow',
  'proj_shadow_bolt',
  'icon_heart',
  'icon_gold',
  'icon_potion',
  'icon_key',
  'icon_sword',
  'icon_shield',
  'particle_pixel',
  'ui_panel_9slice',
];

const placements = [];
function place(name, rows, w, h, x, y, extrude = false) {
  placements.push({ name, sprite: parseGrid(name, rows, w, h), x, y, extrude });
}

// Row 0 & Row 1: 18 opaque 16x16 terrain tiles (20px pitch with 1px extrude + 2px gap)
const tileNames = Object.keys(TILES);
tileNames.forEach((name, idx) => {
  const col = idx % 12;
  const row = Math.floor(idx / 12);
  place(name, TILES[name], 16, 16, 2 + col * 20, 2 + row * 20, true);
});

// Row 2 (y=44): 10 props (16x16, 20px pitch)
Object.keys(PROPS).forEach((name, idx) => {
  place(name, PROPS[name], 16, 16, 2 + idx * 20, 44, false);
});

// Row 3 (y=66): 7 knight sprites (16x16, 20px pitch)
Object.keys(KNIGHT).forEach((name, idx) => {
  place(name, KNIGHT[name], 16, 16, 2 + idx * 20, 66, false);
});

// Row 4 (y=88): 8 enemy sprites (16x16, 20px pitch)
Object.keys(ENEMIES).forEach((name, idx) => {
  place(name, ENEMIES[name], 16, 16, 2 + idx * 20, 88, false);
});

// Row 5 (y=112): 4 Dark Warden Boss sprites (32x32, 36px pitch)
Object.keys(BOSS).forEach((name, idx) => {
  place(name, BOSS[name], 32, 32, 2 + idx * 36, 112, false);
});

// Row 6 (y=152): 24x24 FX & 9-slice panel (30px pitch)
place('fx_slash_arc', FX_SLASH_ARC, 24, 24, 2, 152, false);
place('fx_parry_ring', FX_PARRY_RING, 24, 24, 32, 152, false);
place('ui_panel_9slice', UI_PANEL_9SLICE, 24, 24, 62, 152, false);

// Row 7 (y=184): Projectiles, Icons & Particle
place('proj_arrow', PROJ_ARROW, 16, 8, 2, 188, false);
place('proj_shadow_bolt', PROJ_SHADOW_BOLT, 12, 12, 24, 186, false);
Object.keys(ICONS).forEach((name, idx) => {
  place(name, ICONS[name], 16, 16, 42 + idx * 20, 184, false);
});
place('particle_pixel', PARTICLE_PIXEL, 4, 4, 166, 190, false);

// Verify all expected frames present & zero overlaps (including extruded gutters)
const placedNames = new Set(placements.map((p) => p.name));
for (const req of EXPECTED_FRAME_NAMES) {
  if (!placedNames.has(req)) {
    throw new Error(`Missing required frame: ${req}`);
  }
}
if (placements.length !== EXPECTED_FRAME_NAMES.length) {
  throw new Error(
    `Frame count mismatch: placed ${placements.length}, expected ${EXPECTED_FRAME_NAMES.length}`,
  );
}

for (let i = 0; i < placements.length; i++) {
  const a = placements[i];
  const padA = a.extrude ? 1 : 0;
  const ax1 = a.x - padA;
  const ay1 = a.y - padA;
  const ax2 = a.x + a.sprite.w + padA;
  const ay2 = a.y + a.sprite.h + padA;
  if (ax1 < 0 || ay1 < 0 || ax2 > ATLAS_W || ay2 > ATLAS_H) {
    throw new Error(`Frame "${a.name}" exceeds atlas bounds [${ax1},${ay1},${ax2},${ay2}]`);
  }
  for (let j = i + 1; j < placements.length; j++) {
    const b = placements[j];
    const padB = b.extrude ? 1 : 0;
    const bx1 = b.x - padB;
    const by1 = b.y - padB;
    const bx2 = b.x + b.sprite.w + padB;
    const by2 = b.y + b.sprite.h + padB;
    const overlaps = ax1 < bx2 && ax2 > bx1 && ay1 < by2 && ay2 > by1;
    if (overlaps) {
      throw new Error(`Overlapping frames: "${a.name}" and "${b.name}"`);
    }
  }
}

// Render RGBA buffer and build PixiJS v8 Spritesheet JSON
const atlas = Buffer.alloc(ATLAS_W * ATLAS_H * 4);
const frames = {};
for (const p of placements) {
  blit(atlas, ATLAS_W, p.sprite, p.x, p.y, p.extrude);
  frames[p.name] = {
    frame: { x: p.x, y: p.y, w: p.sprite.w, h: p.sprite.h },
    rotated: false,
    trimmed: false,
    spriteSourceSize: { x: 0, y: 0, w: p.sprite.w, h: p.sprite.h },
    sourceSize: { w: p.sprite.w, h: p.sprite.h },
  };
}

const sheetJson = {
  frames,
  meta: {
    image: 'emberkeep-atlas.png',
    format: 'RGBA8888',
    size: { w: ATLAS_W, h: ATLAS_H },
    scale: '1',
  },
};

fs.mkdirSync(OUT_DIR, { recursive: true });
const pngBytes = encodePng(atlas, ATLAS_W, ATLAS_H);
fs.writeFileSync(PNG_PATH, pngBytes);
fs.writeFileSync(JSON_PATH, `${JSON.stringify(sheetJson, null, 2)}\n`, 'utf8');

// Optional --preview <path> writes a 4x nearest-neighbor preview over dark ink for visual inspection
const previewIdx = process.argv.indexOf('--preview');
if (previewIdx !== -1 && process.argv[previewIdx + 1]) {
  const scale = 4;
  const pw = ATLAS_W * scale;
  const ph = ATLAS_H * scale;
  const prev = Buffer.alloc(pw * ph * 4);
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const sx = Math.floor(x / scale);
      const sy = Math.floor(y / scale);
      const sIdx = (sy * ATLAS_W + sx) * 4;
      const dIdx = (y * pw + x) * 4;
      const a = atlas[sIdx + 3] / 255;
      // Subtle dark slate checker behind transparent pixels
      const checker = ((Math.floor(x / 8) + Math.floor(y / 8)) & 1) === 0 ? 28 : 36;
      const bgR = checker;
      const bgG = checker + 2;
      const bgB = checker + 14;
      prev[dIdx] = Math.round(atlas[sIdx] * a + bgR * (1 - a));
      prev[dIdx + 1] = Math.round(atlas[sIdx + 1] * a + bgG * (1 - a));
      prev[dIdx + 2] = Math.round(atlas[sIdx + 2] * a + bgB * (1 - a));
      prev[dIdx + 3] = 255;
    }
  }
  const outPreview = path.resolve(process.argv[previewIdx + 1]);
  fs.mkdirSync(path.dirname(outPreview), { recursive: true });
  fs.writeFileSync(outPreview, encodePng(prev, pw, ph));
  console.log(`Preview written: ${outPreview}`);
}

console.log(
  `Built ${PNG_PATH} (${pngBytes.length} bytes) & ${JSON_PATH} (${placements.length} frames, 0 overlaps)`,
);
