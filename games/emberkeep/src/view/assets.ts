import { Assets, BitmapFont, type Spritesheet, type Texture } from 'brought/render';

export const ATLAS_URL = './art/emberkeep-atlas.json';
export const PIXEL_BITMAP_FONT = 'EmberkeepPixel';

export interface EmberkeepAtlas {
  readonly sheet: Spritesheet;
  frame(name: string): Texture;
  unload(): Promise<void>;
}

let bitmapFontInstalled = false;

export function ensurePixelBitmapFont(): void {
  if (bitmapFontInstalled) {
    return;
  }
  BitmapFont.install({
    name: PIXEL_BITMAP_FONT,
    style: {
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 18,
      fontWeight: 'bold',
      fill: 0xffffff,
      stroke: { color: 0x181425, width: 3 },
      padding: 2,
    },
    chars: [
      [' ', '~'],
      ['·', '·'],
      ['×', '×'],
      ['—', '—'],
    ],
  });
  bitmapFontInstalled = true;
}

export async function loadEmberkeepAtlas(): Promise<EmberkeepAtlas> {
  ensurePixelBitmapFont();
  const sheet = await Assets.load<Spritesheet>(ATLAS_URL);
  if (sheet.textureSource) {
    sheet.textureSource.scaleMode = 'nearest';
  }
  for (const tex of Object.values(sheet.textures)) {
    tex.source.scaleMode = 'nearest';
  }

  return {
    sheet,
    frame(name: string): Texture {
      const tex = sheet.textures[name];
      if (!tex) {
        throw new Error(`Missing atlas frame: ${name}`);
      }
      return tex;
    },
    async unload(): Promise<void> {
      await Assets.unload(ATLAS_URL);
    },
  };
}
