import { PIXI, type AssetLoadProgress } from 'brought/render';
import {
  PIXI3D,
  createAssetScope3D,
  createModelAnimator3D,
  createUpdatableScheduler,
  disposeModel3DClonedMaterials,
  normalizeModel3D,
  trackClonedMaterials,
  type AssetScope3D,
  type AssetScope3DEntry,
  type ModelAnimator3D,
  type Scene3DSource,
  type UpdatableScheduler,
} from 'brought/render3d';

export type CharacterAssetKey =
  | 'hero'
  | 'enemy_stalker'
  | 'enemy_caster'
  | 'enemy_sentinel'
  | 'boss_warden';

export type PropAssetKey =
  | 'riftblade'
  | 'pillar_ruin'
  | 'pillar_broken'
  | 'arch_gate'
  | 'rune_shrine'
  | 'brazier'
  | 'wall_ruin'
  | 'tree_cypress'
  | 'tree_canopy'
  | 'rock_cluster'
  | 'crystal_pickup';

export type ModelAssetKey = CharacterAssetKey | PropAssetKey;

export type CharacterClipName =
  | 'Idle'
  | 'Walk'
  | 'Run'
  | 'Attack'
  | 'Special'
  | 'Hit'
  | 'Death';

export const CHARACTER_TARGET_HEIGHTS: Readonly<Record<CharacterAssetKey, number>> = {
  hero: 1.85,
  enemy_stalker: 1.75,
  enemy_caster: 1.85,
  enemy_sentinel: 2.25,
  boss_warden: 2.55,
};

export const MODEL_ASSET_PATHS: Readonly<Record<ModelAssetKey, string>> = {
  hero: './models/characters/hero_riftblade.glb',
  enemy_stalker: './models/characters/enemy_stalker.glb',
  enemy_caster: './models/characters/enemy_caster.glb',
  enemy_sentinel: './models/characters/enemy_brute.glb',
  boss_warden: './models/characters/boss_rift_warden.glb',
  riftblade: './models/weapons/riftblade.glb',
  pillar_ruin: './models/environment/pillar_ruin.glb',
  pillar_broken: './models/environment/pillar_broken.glb',
  arch_gate: './models/environment/arch_gate.glb',
  rune_shrine: './models/environment/rune_shrine.glb',
  brazier: './models/environment/brazier.glb',
  wall_ruin: './models/environment/wall_ruin.glb',
  tree_cypress: './models/environment/tree_cypress.glb',
  tree_canopy: './models/environment/tree_canopy.glb',
  rock_cluster: './models/environment/rock_cluster.glb',
  crystal_pickup: './models/environment/crystal_pickup.glb',
};

export interface RiggedCharacterInstance {
  readonly key: CharacterAssetKey;
  readonly root: PIXI3D.Container3D;
  readonly model: PIXI3D.Model3D;
  readonly animator: ModelAnimator3D | null;
  readonly targetHeight: number;
  readonly baseScale: number;
  playClip(clip: CharacterClipName, options?: {
    readonly loop?: boolean;
    readonly speed?: number;
    readonly fadeSeconds?: number;
    readonly restart?: boolean;
  }): void;
  setEmissive(color: number, strength: number): void;
  dispose(): void;
}

export interface RiftbladeAssets {
  readonly scope: AssetScope3D;
  readonly scheduler: UpdatableScheduler;
  readonly particleTexture: PIXI.Texture;
  readonly floorTexture: PIXI.Texture;
  getSource(key: ModelAssetKey): Scene3DSource;
  createRiggedCharacter(key: CharacterAssetKey, options?: {
    readonly cloneMaterials?: boolean;
    readonly label?: string;
  }): RiggedCharacterInstance;
  createStaticProp(key: PropAssetKey, options?: {
    readonly scale?: number | { readonly x: number; readonly y: number; readonly z: number };
    readonly position?: { readonly x: number; readonly y: number; readonly z: number };
    readonly rotationY?: number;
    readonly castShadow?: boolean;
    readonly receiveShadow?: boolean;
    readonly label?: string;
  }): PIXI3D.Model3D;
  update(dtSeconds: number): void;
  dispose(): Promise<void>;
}

function createSoftGlowTexture(): PIXI.Texture {
  if (typeof document === 'undefined') {
    return PIXI.Texture.WHITE;
  }
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return PIXI.Texture.WHITE;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.7, 'rgba(255, 255, 255, 0.2)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  return PIXI.Texture.from(canvas);
}

/**
 * Generates a stylized sunlit sandstone courtyard flagstone tile texture.
 * Seamless 256x256 tile repeated cleanly over courtyard floors and bridges.
 */
function createSandstoneFloorTexture(): PIXI.Texture {
  if (typeof document === 'undefined') {
    return PIXI.Texture.WHITE;
  }
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return PIXI.Texture.WHITE;

  // Base weathered mortar color
  ctx.fillStyle = '#9a8466';
  ctx.fillRect(0, 0, size, size);

  // Stylized warm sandstone flagstones (4x4 staggered grid)
  const palette = ['#d8c19e', '#cfb58e', '#dfc9a8', '#c8ad84', '#d4bc96'];
  const rows = 4;
  const cols = 4;
  const cellW = size / cols;
  const cellH = size / rows;
  const gap = 3;

  for (let r = 0; r < rows; r++) {
    const rowOffset = (r % 2) * (cellW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const idx = Math.abs(r * 7 + c * 13) % palette.length;
      const x = c * cellW + rowOffset + gap * 0.5;
      const y = r * cellH + gap * 0.5;
      const w = cellW - gap;
      const h = cellH - gap;

      ctx.fillStyle = palette[idx]!;
      ctx.fillRect(x, y, w, h);

      // Subtle sunlit bevel highlight along top/left edges
      ctx.fillStyle = 'rgba(255, 246, 224, 0.22)';
      ctx.fillRect(x, y, w, 2);
      ctx.fillRect(x, y, 2, h);

      // Subtle warm shadow along bottom/right edges
      ctx.fillStyle = 'rgba(92, 68, 42, 0.18)';
      ctx.fillRect(x, y + h - 2, w, 2);
      ctx.fillRect(x + w - 2, y, 2, h);
    }
  }

  // Subtle carved decorative diamond inlay at center
  ctx.strokeStyle = 'rgba(130, 108, 76, 0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, size - 8, size - 8);

  const tex = PIXI.Texture.from(canvas);
  tex.source.style.addressMode = 'repeat';
  tex.source.style.update();
  return tex;
}

/**
 * Load all 16 verified Riftblade GLB models via `createAssetScope3D()` using strictly
 * relative `./models/...` URLs (zero Draco), and expose helpers for normalized rigged
 * characters (`Container3D` wrapper + normalized child `Model3D` + `ModelAnimator3D`).
 */
export async function loadRiftbladeAssets(
  renderer?: PIXI.Renderer | null,
  onProgress?: (progress: AssetLoadProgress) => void,
): Promise<RiftbladeAssets> {
  const scope = createAssetScope3D({
    renderer: renderer ?? null,
    buildBvhOnLoad: false,
  });

  const entries: AssetScope3DEntry[] = (Object.keys(MODEL_ASSET_PATHS) as ModelAssetKey[]).map(
    (alias) => ({
      kind: 'pixi',
      alias,
      src: MODEL_ASSET_PATHS[alias],
    }),
  );

  await scope.load(entries, onProgress);

  const scheduler = createUpdatableScheduler();
  const particleTexture = createSoftGlowTexture();
  const floorTexture = createSandstoneFloorTexture();

  const getSource = (key: ModelAssetKey): Scene3DSource => {
    const src = scope.get<Scene3DSource>(key);
    if (!src) {
      throw new Error(`Riftblade 3D asset '${key}' was not loaded in AssetScope3D`);
    }
    return src;
  };

  const createRiggedCharacter = (
    key: CharacterAssetKey,
    options?: { readonly cloneMaterials?: boolean; readonly label?: string },
  ): RiggedCharacterInstance => {
    const source = getSource(key);
    const targetHeight = CHARACTER_TARGET_HEIGHTS[key];
    const root = new PIXI3D.Container3D({
      label: options?.label ?? `char_${key}`,
    });

    // CRITICAL @pixi/3d pattern: Model3D is a child of `root` so `applyTransform3D`
    // writes ECS position/quaternion/scale onto `root` without clobbering
    // `normalizeModel3D`'s local scale/grounding offset.
    const model = new PIXI3D.Model3D({
      source,
      autoUpdate: false,
      castShadow: true,
      receiveShadow: true,
    });
    const norm = normalizeModel3D(model, {
      targetHeight,
      anchorY: 'bottom',
      centerXZ: true,
    });
    root.addChild(model);

    const shouldClone = options?.cloneMaterials ?? true;
    const clonedMaterials = shouldClone
      ? trackClonedMaterials(model, (mat) => {
          if (mat instanceof PIXI3D.Material3D) {
            return mat.clone({ emissive: { color: 0xffffff, strength: 0 } });
          }
          return mat.clone();
        })
      : [];
    if (shouldClone) {
      scope.trackModel(model);
    }

    const animator = model.player
      ? createModelAnimator3D(model, {
          defaultClip: 'Idle',
          initialClip: 'Idle',
          defaultFadeSeconds: 0.14,
        })
      : null;

    const unregisterAnimator = animator
      ? scheduler.register((dtSeconds) => animator.update(dtSeconds))
      : () => {};

    let activeClip: CharacterClipName = 'Idle';
    let lastEmissiveColor = 0xffffff;
    let lastEmissiveStrength = 0;
    let disposed = false;

    return {
      key,
      root,
      model,
      animator,
      targetHeight,
      baseScale: norm.scale,
      playClip(clip, clipOpts): void {
        if (disposed || !animator) return;
        const loop = clipOpts?.loop ?? (clip === 'Idle' || clip === 'Walk' || clip === 'Run');
        const speed = clipOpts?.speed ?? 1;
        const restart = clipOpts?.restart ?? false;
        const fade = clipOpts?.fadeSeconds ?? 0.14;

        if (!restart && activeClip === clip) {
          const state = animator.player.getState(clip);
          if (state) {
            state.animationSpeed = speed;
            state.loop = loop;
          }
          return;
        }

        activeClip = clip;
        if (restart) {
          animator.play(clip, { loop, speed, restart: true });
        } else {
          animator.crossFadeTo(clip, fade, { loop, speed });
        }
      },
      setEmissive(color, strength): void {
        if (disposed) return;
        if (color === lastEmissiveColor && Math.abs(strength - lastEmissiveStrength) < 0.01) {
          return;
        }
        lastEmissiveColor = color;
        lastEmissiveStrength = strength;
        for (const mat of clonedMaterials) {
          if (mat instanceof PIXI3D.Material3D && mat.emissive) {
            mat.emissive.color = color;
            mat.emissive.strength = strength;
          }
        }
      },
      dispose(): void {
        if (disposed) return;
        disposed = true;
        unregisterAnimator();
        animator?.dispose();
        if (shouldClone) {
          scope.untrackModel(model);
          disposeModel3DClonedMaterials(model, { restoreSource: false });
        }
      },
    };
  };

  const createStaticProp = (
    key: PropAssetKey,
    options?: {
      readonly scale?: number | { readonly x: number; readonly y: number; readonly z: number };
      readonly position?: { readonly x: number; readonly y: number; readonly z: number };
      readonly rotationY?: number;
      readonly castShadow?: boolean;
      readonly receiveShadow?: boolean;
      readonly label?: string;
    },
  ): PIXI3D.Model3D => {
    const source = getSource(key);
    const model = new PIXI3D.Model3D({
      source,
      autoUpdate: false,
      castShadow: options?.castShadow ?? true,
      receiveShadow: options?.receiveShadow ?? true,
      label: options?.label ?? `prop_${key}`,
    });
    if (options?.position) {
      model.position.set(options.position.x, options.position.y, options.position.z);
    }
    if (options?.rotationY !== undefined && options.rotationY !== 0) {
      model.rotation.set(0, options.rotationY, 0);
    }
    if (options?.scale !== undefined) {
      if (typeof options.scale === 'number') {
        model.scale.set(options.scale, options.scale, options.scale);
      } else {
        model.scale.set(options.scale.x, options.scale.y, options.scale.z);
      }
    }
    return model;
  };

  return {
    scope,
    scheduler,
    particleTexture,
    floorTexture,
    getSource,
    createRiggedCharacter,
    createStaticProp,
    update(dtSeconds: number): void {
      scheduler.update(dtSeconds);
    },
    async dispose(): Promise<void> {
      scheduler.clear();
      if (particleTexture !== PIXI.Texture.WHITE) {
        particleTexture.destroy(true);
      }
      if (floorTexture !== PIXI.Texture.WHITE) {
        floorTexture.destroy(true);
      }
      await scope.dispose();
    },
  };
}
