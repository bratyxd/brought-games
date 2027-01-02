import { PIXI, type AccessibilityController } from 'brought/render';
import {
  PIXI3D,
  PIXI3DExtras,
  WorldLabelLayer,
  type BroughtRenderer3D,
} from 'brought/render3d';
import {
  GAME_TUNING,
  type CombatFeedbackPayload,
  type TelegraphViewSnapshot,
  type ViewStateSnapshot,
} from '../sim/index.ts';
import type { RiftbladeAssets } from './assets.ts';
import type { EntityRenderController } from './render.ts';
import type { CitadelSceneHandle } from './scene.ts';

export interface CombatVfxHandle {
  handleEvent(event: CombatFeedbackPayload): void;
  update(dtSeconds: number, snapshot: ViewStateSnapshot): void;
  consumeHitStop(dtSeconds: number): boolean;
  clearTransients(): void;
  dispose(): void;
}

interface TelegraphNodeEntry {
  readonly id: number;
  readonly shape: TelegraphViewSnapshot['shape'];
  readonly root: PIXI3D.Container3D;
  readonly outerMat: PIXI3D.FlatMaterial;
  readonly innerMat: PIXI3D.FlatMaterial;
  readonly outerMesh: PIXI3D.Mesh3D;
  readonly innerMesh: PIXI3D.Mesh3D;
  readonly ownedGeometries: PIXI3D.Geometry3D[];
  angleRad: number;
}

interface TransientMeshEffect {
  readonly node: PIXI3D.Container3D;
  readonly materials: readonly PIXI3D.FlatMaterial[];
  readonly ownedGeometries: readonly PIXI3D.Geometry3D[];
  age: number;
  readonly duration: number;
  readonly updateFn: (t: number, dt: number) => void;
}

interface FloatingCallout {
  readonly id: string;
  readonly label: PIXI.BitmapText;
  readonly baseX: number;
  readonly baseY: number;
  readonly baseZ: number;
  age: number;
  readonly duration: number;
  readonly riseHeight: number;
}

function buildConeWedgeGeometry(angleRad: number, segments = 18): PIXI3D.Geometry3D {
  const halfAngle = Math.max(0.05, Math.min(Math.PI, angleRad * 0.5));
  const vertCount = segments + 2;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const indices = new Uint16Array(segments * 3);

  // Center vertex 0
  positions[0] = 0;
  positions[1] = 0;
  positions[2] = 0;
  normals[0] = 0;
  normals[1] = 1;
  normals[2] = 0;

  for (let i = 0; i <= segments; i++) {
    const a = -halfAngle + (i / segments) * (halfAngle * 2);
    const vIdx = i + 1;
    positions[vIdx * 3] = Math.sin(a);
    positions[vIdx * 3 + 1] = 0;
    positions[vIdx * 3 + 2] = Math.cos(a);
    normals[vIdx * 3] = 0;
    normals[vIdx * 3 + 1] = 1;
    normals[vIdx * 3 + 2] = 0;
  }

  for (let i = 0; i < segments; i++) {
    // Counter-clockwise from +Y looking down (x = sin a, z = cos a; increasing a sweeps +X around +Z)
    indices[i * 3] = 0;
    indices[i * 3 + 1] = i + 2;
    indices[i * 3 + 2] = i + 1;
  }

  return new PIXI3D.Geometry3D({ positions, normals, indices });
}

export function createCombatVfx(options: {
  readonly renderer: BroughtRenderer3D;
  readonly assets: RiftbladeAssets;
  readonly entities: EntityRenderController;
  readonly scene: CitadelSceneHandle;
  readonly accessibility: AccessibilityController;
}): CombatVfxHandle {
  const { renderer, assets, entities, scene, accessibility } = options;
  const { world3d, view3d, hudLayer } = renderer;

  const vfxRoot = new PIXI3D.Container3D({ label: 'combat_vfx_root' });
  world3d.addChild(vfxRoot);

  // ── 1. Shared Reusable Geometries ───────────────────────────────────────
  const sharedGeos: PIXI3D.Geometry3D[] = [];
  const sharedMats: PIXI3D.BaseMaterial3D[] = [];
  const trackGeo = <T extends PIXI3D.Geometry3D>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const trackMat = <T extends PIXI3D.BaseMaterial3D>(m: T): T => {
    sharedMats.push(m);
    return m;
  };

  const unitRingGeo = trackGeo(
    new PIXI3D.TorusGeometry({ radius: 1.0, tube: 0.055, radialSegments: 8, tubularSegments: 36 }),
  );
  const unitDiscGeo = trackGeo(
    new PIXI3D.CylinderGeometry({ radiusTop: 1.0, radiusBottom: 1.0, height: 0.02, radialSegments: 32 }),
  );
  const unitPlaneGeo = trackGeo(new PIXI3D.PlaneGeometry({ width: 1, height: 1 }));
  const unitSphereGeo = trackGeo(new PIXI3D.SphereGeometry({ radius: 1.0, widthSegments: 20, heightSegments: 14 }));
  const lightPillarGeo = trackGeo(
    new PIXI3D.CylinderGeometry({ radiusTop: 0.55, radiusBottom: 0.9, height: 7.5, radialSegments: 18, openEnded: true }),
  );
  const slashArcGeo = trackGeo(
    new PIXI3D.TorusGeometry({
      radius: 1.0,
      tube: 0.13,
      radialSegments: 8,
      tubularSegments: 22,
      arc: Math.PI * 0.72,
    }),
  );

  // ── 2. Dynamic 3D Rift Tether Beam (Hero <-> Riftblade) ─────────────────
  const TETHER_POINTS = 10;
  const mainTetherPoints = new Float32Array(TETHER_POINTS * 3);
  const mainTetherGeo = trackGeo(
    new PIXI3DExtras.RibbonGeometry({
      points: mainTetherPoints,
      width: 0.14,
      widthUnits: 'world',
      dynamic: true,
    }),
  );
  const mainTetherMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0x38f2ff,
      alphaMode: 'blend',
      alpha: 0.88,
      fog: false,
    }),
  );
  const mainTetherMesh = new PIXI3D.Mesh3D({
    geometry: mainTetherGeo,
    material: mainTetherMat,
    castShadow: false,
    receiveShadow: false,
    visible: false,
    label: 'rift_tether_main',
  });
  vfxRoot.addChild(mainTetherMesh);

  // Pooled enemy tether ribbons (Riftblade/Hero <-> every tethered enemy)
  const MAX_ENEMY_TETHERS = 10;
  const ENEMY_TETHER_POINTS = 6;
  const enemyTethers: {
    readonly mesh: PIXI3D.Mesh3D;
    readonly geo: PIXI3DExtras.RibbonGeometry;
    readonly points: Float32Array;
  }[] = [];
  const enemyTetherMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0x67e8f9,
      alphaMode: 'blend',
      alpha: 0.68,
      fog: false,
    }),
  );
  for (let i = 0; i < MAX_ENEMY_TETHERS; i++) {
    const pts = new Float32Array(ENEMY_TETHER_POINTS * 3);
    const geo = trackGeo(
      new PIXI3DExtras.RibbonGeometry({
        points: pts,
        width: 0.075,
        widthUnits: 'world',
        dynamic: true,
      }),
    );
    const mesh = new PIXI3D.Mesh3D({
      geometry: geo,
      material: enemyTetherMat,
      castShadow: false,
      receiveShadow: false,
      visible: false,
    });
    vfxRoot.addChild(mesh);
    enemyTethers.push({ mesh, geo, points: pts });
  }

  // ── 3. Pooled 3D Particle Systems (`autoUpdate: false`) ─────────────────
  const burstParticles = new PIXI3DExtras.ParticleSystem3D({
    texture: assets.particleTexture,
    autoUpdate: false,
    blendMode: 'add',
    capacity: 420,
    emitRate: 0,
    shape: new PIXI3DExtras.SphereShape({ radius: 0.2 }),
    life: [0.22, 0.55],
    speed: [2.8, 7.2],
    size: [0.18, 0.34],
    sizeEnd: 0.02,
    alpha: 0.95,
    alphaEnd: 0,
    color: 0x38f2ff,
    colorEnd: 0xffffff,
    gravity: 6.5,
    drag: 1.8,
  });
  vfxRoot.addChild(burstParticles);
  const unsubBurstParticles = assets.scheduler.register(burstParticles);

  const moteParticles = new PIXI3DExtras.ParticleSystem3D({
    texture: assets.particleTexture,
    autoUpdate: false,
    blendMode: 'add',
    capacity: 220,
    emitRate: 0,
    shape: new PIXI3DExtras.ConeShape({ angle: 28, radius: 0.45 }),
    life: [0.55, 1.15],
    speed: [1.0, 2.6],
    size: [0.18, 0.32],
    sizeEnd: 0.03,
    alpha: 0.9,
    alphaEnd: 0,
    color: 0xfacc15,
    colorEnd: 0xffffff,
    gravity: -1.4,
    drag: 0.9,
  });
  vfxRoot.addChild(moteParticles);
  const unsubMoteParticles = assets.scheduler.register(moteParticles);

  // ── 4. 2D Screen-Edge Vignette Overlays (Chrono-Break & Hero Hit) ───────
  // Pure PixiJS Graphics edge vignette — works identically on WebGPU & WebGL2!
  const overlayLayer = new PIXI.Container({ label: 'vfx_screen_overlays' });
  overlayLayer.eventMode = 'none';
  overlayLayer.interactiveChildren = false;
  hudLayer.addChild(overlayLayer);

  const chronoVignette = new PIXI.Graphics();
  chronoVignette.alpha = 0;
  chronoVignette.visible = false;
  const damageVignette = new PIXI.Graphics();
  damageVignette.alpha = 0;
  damageVignette.visible = false;
  overlayLayer.addChild(chronoVignette, damageVignette);

  const drawEdgeVignette = (gfx: PIXI.Graphics, width: number, height: number, color: number): void => {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const thick = Math.max(24, Math.min(w, h) * 0.085);
    gfx.clear();
    // Layered soft inner edge bands for clean dual-backend vignette
    const bands = [
      { inset: 0, size: thick * 0.38, alpha: 0.38 },
      { inset: thick * 0.32, size: thick * 0.42, alpha: 0.2 },
      { inset: thick * 0.68, size: thick * 0.45, alpha: 0.09 },
    ];
    for (const b of bands) {
      const x = b.inset;
      const y = b.inset;
      const bw = Math.max(1, w - b.inset * 2);
      const bh = Math.max(1, h - b.inset * 2);
      const s = b.size;
      gfx.rect(x, y, bw, s).fill({ color, alpha: b.alpha });
      gfx.rect(x, y + bh - s, bw, s).fill({ color, alpha: b.alpha });
      gfx.rect(x, y + s, s, Math.max(0, bh - s * 2)).fill({ color, alpha: b.alpha });
      gfx.rect(x + bw - s, y + s, s, Math.max(0, bh - s * 2)).fill({ color, alpha: b.alpha });
    }
  };

  const redrawVignettes = (w: number, h: number): void => {
    drawEdgeVignette(chronoVignette, w, h, 0x22d3ee);
    drawEdgeVignette(damageVignette, w, h, 0xef4444);
  };
  redrawVignettes(renderer.width, renderer.height);
  const unsubResize = renderer.onResize(redrawVignettes);

  // ── 5. Floating World Damage Callouts (`WorldLabelLayer`) ───────────────
  const calloutLayer = new WorldLabelLayer('combat_callouts');
  calloutLayer.eventMode = 'none';
  calloutLayer.interactiveChildren = false;
  hudLayer.addChild(calloutLayer);

  const callouts: FloatingCallout[] = [];
  let nextCalloutId = 1;

  const spawnCallout = (
    text: string,
    x: number,
    y: number,
    z: number,
    color: number,
    fontSize: number,
    duration = GAME_TUNING.juice.damageFloatDurationSec,
  ): void => {
    const id = `callout_${nextCalloutId++}`;
    const label = new PIXI.BitmapText({
      text,
      style: {
        fontFamily: 'sans-serif',
        fontSize,
        fontWeight: 'bold',
        fill: color,
        stroke: { color: 0x0b1020, width: 3 },
      },
    });
    label.anchor.set(0.5, 0.5);
    label.eventMode = 'none';

    const jitterX = (((nextCalloutId * 37) % 100) / 100 - 0.5) * 0.55;
    const entry: FloatingCallout = {
      id,
      label,
      baseX: x + jitterX,
      baseY: y,
      baseZ: z,
      age: 0,
      duration,
      riseHeight: 1.45,
    };
    calloutLayer.track(id, label, () => {
      const progress = Math.min(1, entry.age / entry.duration);
      const easeOut = 1 - (1 - progress) * (1 - progress);
      return { x: entry.baseX, y: entry.baseY + easeOut * entry.riseHeight, z: entry.baseZ };
    });
    callouts.push(entry);
  };

  // ── 6. Crisp Ground Telegraphs (`y = 0.04`, `castShadow: false`) ────────
  const telegraphNodes = new Map<number, TelegraphNodeEntry>();

  const createTelegraphEntry = (t: TelegraphViewSnapshot): TelegraphNodeEntry => {
    const root = new PIXI3D.Container3D({ label: `telegraph_${t.shape}_${t.id}` });
    const outerMat = new PIXI3D.FlatMaterial({
      baseColor: 0xff5a2a,
      alphaMode: 'blend',
      alpha: 0.72,
      doubleSided: true,
      fog: false,
    });
    const innerMat = new PIXI3D.FlatMaterial({
      baseColor: 0xff3b2f,
      alphaMode: 'blend',
      alpha: 0.3,
      doubleSided: true,
      fog: false,
    });
    const ownedGeometries: PIXI3D.Geometry3D[] = [];

    let outerMesh: PIXI3D.Mesh3D;
    let innerMesh: PIXI3D.Mesh3D;

    if (t.shape === 'circle') {
      outerMesh = new PIXI3D.Mesh3D({
        geometry: unitRingGeo,
        material: outerMat,
        scale: { x: 1, y: 0.16, z: 1 },
        castShadow: false,
        receiveShadow: false,
      });
      innerMesh = new PIXI3D.Mesh3D({
        geometry: unitDiscGeo,
        material: innerMat,
        position: { x: 0, y: -0.005, z: 0 },
        castShadow: false,
        receiveShadow: false,
      });
    } else if (t.shape === 'cone') {
      const wedgeGeo = buildConeWedgeGeometry(Math.max(0.15, t.angleRad));
      ownedGeometries.push(wedgeGeo);
      outerMesh = new PIXI3D.Mesh3D({
        geometry: wedgeGeo,
        material: outerMat,
        castShadow: false,
        receiveShadow: false,
      });
      innerMesh = new PIXI3D.Mesh3D({
        geometry: wedgeGeo,
        material: innerMat,
        position: { x: 0, y: 0.008, z: 0 },
        castShadow: false,
        receiveShadow: false,
      });
    } else {
      // 'line' beam lane extending along +Z from origin
      outerMesh = new PIXI3D.Mesh3D({
        geometry: unitPlaneGeo,
        material: outerMat,
        rotation: { x: -Math.PI / 2, y: 0, z: 0 },
        castShadow: false,
        receiveShadow: false,
      });
      innerMesh = new PIXI3D.Mesh3D({
        geometry: unitPlaneGeo,
        material: innerMat,
        rotation: { x: -Math.PI / 2, y: 0, z: 0 },
        position: { x: 0, y: 0.008, z: 0 },
        castShadow: false,
        receiveShadow: false,
      });
    }

    root.addChild(outerMesh, innerMesh);
    vfxRoot.addChild(root);
    return {
      id: t.id,
      shape: t.shape,
      root,
      outerMat,
      innerMat,
      outerMesh,
      innerMesh,
      ownedGeometries,
      angleRad: t.angleRad,
    };
  };

  const destroyTelegraphEntry = (entry: TelegraphNodeEntry): void => {
    entry.root.removeFromParent();
    if (!entry.root.destroyed) {
      entry.root.destroy({ children: true });
    }
    entry.outerMat.destroy();
    entry.innerMat.destroy();
    for (const g of entry.ownedGeometries) {
      g.destroy();
    }
  };

  // ── 7. Transient 3D VFX Helpers (Rings, Slashes, Streaks, Ripples) ──────
  const transients: TransientMeshEffect[] = [];

  const spawnRing = (opts: {
    readonly x: number;
    readonly y?: number;
    readonly z: number;
    readonly startRadius: number;
    readonly endRadius: number;
    readonly color: number;
    readonly duration: number;
    readonly startAlpha?: number;
    readonly rise?: number;
  }): void => {
    const mat = new PIXI3D.FlatMaterial({
      baseColor: opts.color,
      alphaMode: 'blend',
      alpha: opts.startAlpha ?? 0.85,
      fog: false,
    });
    const mesh = new PIXI3D.Mesh3D({
      geometry: unitRingGeo,
      material: mat,
      position: { x: opts.x, y: opts.y ?? 0.08, z: opts.z },
      scale: { x: opts.startRadius, y: 0.25, z: opts.startRadius },
      castShadow: false,
      receiveShadow: false,
    });
    vfxRoot.addChild(mesh);
    const startY = opts.y ?? 0.08;
    const startAlpha = opts.startAlpha ?? 0.85;
    const rise = opts.rise ?? 0;

    transients.push({
      node: mesh,
      materials: [mat],
      ownedGeometries: [],
      age: 0,
      duration: opts.duration,
      updateFn: (t) => {
        const easeOut = 1 - (1 - t) * (1 - t);
        const r = opts.startRadius + (opts.endRadius - opts.startRadius) * easeOut;
        mesh.scale.set(r, 0.25, r);
        if (rise !== 0) {
          mesh.position.set(opts.x, startY + easeOut * rise, opts.z);
        }
        mat.alpha = startAlpha * (1 - t);
      },
    });
  };

  const spawnBeamStreak = (opts: {
    readonly fromX: number;
    readonly fromZ: number;
    readonly toX: number;
    readonly toZ: number;
    readonly y?: number;
    readonly width: number;
    readonly color: number;
    readonly duration: number;
  }): void => {
    const y = opts.y ?? 1.0;
    const pts = new Float32Array([
      opts.fromX, y, opts.fromZ,
      (opts.fromX + opts.toX) * 0.5, y + 0.15, (opts.fromZ + opts.toZ) * 0.5,
      opts.toX, y, opts.toZ,
    ]);
    const geo = new PIXI3DExtras.RibbonGeometry({
      points: pts,
      width: opts.width,
      widthUnits: 'world',
    });
    const mat = new PIXI3D.FlatMaterial({
      baseColor: opts.color,
      alphaMode: 'blend',
      alpha: 0.9,
      fog: false,
    });
    const mesh = new PIXI3D.Mesh3D({
      geometry: geo,
      material: mat,
      castShadow: false,
      receiveShadow: false,
    });
    vfxRoot.addChild(mesh);

    transients.push({
      node: mesh,
      materials: [mat],
      ownedGeometries: [geo],
      age: 0,
      duration: opts.duration,
      updateFn: (t) => {
        mat.alpha = 0.9 * (1 - t);
      },
    });
  };

  const spawnSlashArc = (evt: Extract<CombatFeedbackPayload, { readonly _tag: 'MeleeSwing' }>): void => {
    const isHeavy = evt.comboStep === 4;
    const isFinisher = evt.comboStep === 3;
    const color = isHeavy || evt.isChronoCrit ? 0xfbbf24 : isFinisher ? 0x67f5ff : 0x38f2ff;

    const wrapper = new PIXI3D.Container3D();
    wrapper.position.set(evt.x, 1.05, evt.z);

    const mat = new PIXI3D.FlatMaterial({
      baseColor: color,
      alphaMode: 'blend',
      alpha: 0.88,
      fog: false,
    });
    const arcRadius = Math.max(1.2, evt.range * 0.72);
    const mesh = new PIXI3D.Mesh3D({
      geometry: slashArcGeo,
      material: mat,
      scale: { x: arcRadius, y: isHeavy ? 0.32 : 0.22, z: arcRadius },
      castShadow: false,
      receiveShadow: false,
    });
    wrapper.addChild(mesh);

    const mats: PIXI3D.FlatMaterial[] = [mat];
    if (isHeavy || evt.isChronoCrit) {
      const innerMat = new PIXI3D.FlatMaterial({
        baseColor: 0x38f2ff,
        alphaMode: 'blend',
        alpha: 0.75,
        fog: false,
      });
      const innerMesh = new PIXI3D.Mesh3D({
        geometry: slashArcGeo,
        material: innerMat,
        scale: { x: arcRadius * 0.78, y: 0.2, z: arcRadius * 0.78 },
        castShadow: false,
        receiveShadow: false,
      });
      wrapper.addChild(innerMesh);
      mats.push(innerMat);
    }

    const sweepDir = evt.comboStep % 2 === 0 ? -1 : 1;
    const tiltZ = evt.comboStep === 1 ? 0.16 : evt.comboStep === 2 ? -0.18 : 0.04;
    const baseYaw = evt.yaw - Math.PI * 0.36;
    wrapper.rotation.set(0, baseYaw - sweepDir * 0.35, tiltZ);
    vfxRoot.addChild(wrapper);

    const duration = isHeavy ? 0.24 : 0.17;
    transients.push({
      node: wrapper,
      materials: mats,
      ownedGeometries: [],
      age: 0,
      duration,
      updateFn: (t) => {
        const easeOut = 1 - (1 - t) * (1 - t);
        wrapper.rotation.set(0, baseYaw + sweepDir * (-0.35 + easeOut * 0.85), tiltZ);
        const s = 0.88 + easeOut * 0.22;
        wrapper.scale.set(s, 1, s);
        for (const m of mats) {
          m.alpha = 0.88 * (1 - t);
        }
      },
    });
  };

  const spawnPulseSphere = (opts: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly startRadius: number;
    readonly endRadius: number;
    readonly color: number;
    readonly duration: number;
    readonly startAlpha: number;
  }): void => {
    const mat = new PIXI3D.FlatMaterial({
      baseColor: opts.color,
      alphaMode: 'blend',
      alpha: opts.startAlpha,
      doubleSided: true,
      fog: false,
    });
    const mesh = new PIXI3D.Mesh3D({
      geometry: unitSphereGeo,
      material: mat,
      position: { x: opts.x, y: opts.y, z: opts.z },
      scale: { x: opts.startRadius, y: opts.startRadius, z: opts.startRadius },
      castShadow: false,
      receiveShadow: false,
    });
    vfxRoot.addChild(mesh);

    transients.push({
      node: mesh,
      materials: [mat],
      ownedGeometries: [],
      age: 0,
      duration: opts.duration,
      updateFn: (t) => {
        const easeOut = 1 - (1 - t) * (1 - t);
        const r = opts.startRadius + (opts.endRadius - opts.startRadius) * easeOut;
        mesh.scale.set(r, r, r);
        mat.alpha = opts.startAlpha * (1 - t);
      },
    });
  };

  const spawnLightPillar = (x: number, z: number, color: number, duration: number): void => {
    const mat = new PIXI3D.FlatMaterial({
      baseColor: color,
      alphaMode: 'blend',
      alpha: 0.55,
      doubleSided: true,
      fog: false,
    });
    const mesh = new PIXI3D.Mesh3D({
      geometry: lightPillarGeo,
      material: mat,
      position: { x, y: 3.75, z },
      castShadow: false,
      receiveShadow: false,
    });
    vfxRoot.addChild(mesh);

    transients.push({
      node: mesh,
      materials: [mat],
      ownedGeometries: [],
      age: 0,
      duration,
      updateFn: (t) => {
        const s = 0.75 + t * 0.6;
        mesh.scale.set(s, 1, s);
        mat.alpha = 0.55 * (1 - t);
      },
    });
  };

  // ── 8. Hit-Stop & Vignette State ────────────────────────────────────────
  let hitStopRemainingSec = 0;
  let damageVignetteTimer = 0;
  let elapsedSec = 0;

  const triggerHitStopMs = (ms: number): void => {
    if (ms <= 0 || accessibility.getState().reducedMotion) return;
    hitStopRemainingSec = Math.max(hitStopRemainingSec, ms / 1000);
  };

  const burstSparks = (count: number, x: number, y: number, z: number, color: number): void => {
    const effective = accessibility.getState().reducedMotion ? Math.ceil(count * 0.45) : count;
    if (effective <= 0) return;
    burstParticles.spawn(effective, { position: { x, y, z }, color });
  };

  const burstMotes = (count: number, x: number, y: number, z: number, color: number): void => {
    const effective = accessibility.getState().reducedMotion ? Math.ceil(count * 0.45) : count;
    if (effective <= 0) return;
    moteParticles.spawn(effective, { position: { x, y, z }, color });
  };

  const juice = GAME_TUNING.juice;

  return {
    handleEvent(evt): void {
      switch (evt._tag) {
        case 'MeleeSwing': {
          spawnSlashArc(evt);
          const forwardX = evt.x + Math.sin(evt.yaw) * evt.range * 0.55;
          const forwardZ = evt.z + Math.cos(evt.yaw) * evt.range * 0.55;
          burstSparks(evt.comboStep === 4 ? 12 : 6, forwardX, 1.0, forwardZ, evt.comboStep === 4 ? 0xfbbf24 : 0x38f2ff);
          if (evt.comboStep === 4) {
            scene.addTrauma(0.1);
          }
          break;
        }

        case 'DamageDealt': {
          entities.triggerHitFlash(evt.targetId, evt.isShieldBlocked);
          const dmgRounded = Math.max(1, Math.round(evt.amount));
          if (evt.isShieldBlocked) {
            burstSparks(8, evt.x, evt.y + 1.0, evt.z, 0x93c5fd);
            spawnCallout('BLOCKED', evt.x, evt.y + 2.0, evt.z, 0x94a3b8, 15, 0.58);
            scene.addTrauma(0.05);
          } else {
            const isBig = evt.isCrit || evt.isRupture || evt.isExecute;
            burstSparks(
              juice.particlesHit,
              evt.x,
              evt.y + 1.05,
              evt.z,
              evt.isExecute ? 0xfde047 : evt.isRupture ? 0x22d3ee : evt.isCrit ? 0xfacc15 : 0xffedd5,
            );
            const label = evt.isExecute
              ? `${dmgRounded} EXEC`
              : evt.isRupture
                ? `${dmgRounded} RIP`
                : evt.isCrit
                  ? `${dmgRounded}!`
                  : `${dmgRounded}`;
            const color = evt.isExecute
              ? 0xfde047
              : evt.isRupture
                ? 0x38f2ff
                : evt.isCrit
                  ? 0xfacc15
                  : 0xf8fafc;
            spawnCallout(label, evt.x, evt.y + 1.95, evt.z, color, isBig ? 22 : 17);
            scene.addTrauma(isBig ? juice.traumaHeavy : juice.traumaLight);
            if (isBig) {
              triggerHitStopMs(juice.hitStopMsHeavy);
            }
          }
          break;
        }

        case 'RiftThrow': {
          burstSparks(8, evt.x, 1.0, evt.z, 0x38f2ff);
          scene.addTrauma(0.06);
          break;
        }

        case 'RiftPlant': {
          spawnRing({
            x: evt.x,
            z: evt.z,
            startRadius: 0.35,
            endRadius: 2.1,
            color: 0x22d3ee,
            duration: 0.34,
          });
          burstSparks(10, evt.x, 0.45, evt.z, 0x38f2ff);
          scene.addTrauma(0.06);
          break;
        }

        case 'RiftRupture': {
          spawnRing({
            x: evt.x,
            z: evt.z,
            startRadius: 0.4,
            endRadius: 3.1,
            color: 0x67f5ff,
            duration: 0.34,
          });
          burstSparks(juice.particlesRupture, evt.x, 1.0, evt.z, 0x38f2ff);
          scene.addTrauma(juice.traumaHeavy);
          triggerHitStopMs(juice.hitStopMsHeavy);
          break;
        }

        case 'WarpStrikeNova': {
          spawnBeamStreak({
            fromX: evt.fromX,
            fromZ: evt.fromZ,
            toX: evt.toX,
            toZ: evt.toZ,
            width: 0.34,
            color: 0x38f2ff,
            duration: 0.28,
          });
          spawnRing({
            x: evt.toX,
            z: evt.toZ,
            startRadius: 0.5,
            endRadius: evt.radius,
            color: 0x22d3ee,
            duration: 0.36,
          });
          spawnRing({
            x: evt.toX,
            z: evt.toZ,
            y: 0.25,
            startRadius: 0.3,
            endRadius: evt.radius * 0.72,
            color: 0xfef08a,
            duration: 0.28,
          });
          burstSparks(juice.particlesWarpNova, evt.toX, 0.85, evt.toZ, 0x38f2ff);
          scene.addTrauma(juice.traumaWarpNova);
          triggerHitStopMs(juice.hitStopMsHeavy);
          break;
        }

        case 'ChronoBreakTriggered': {
          spawnPulseSphere({
            x: evt.x,
            y: 1.0,
            z: evt.z,
            startRadius: 0.6,
            endRadius: 9.5,
            color: 0x38f2ff,
            duration: 0.42,
            startAlpha: 0.34,
          });
          burstMotes(14, evt.x, 0.6, evt.z, 0x67e8f9);
          spawnCallout('CHRONO-BREAK', evt.x, 2.5, evt.z, 0x67f5ff, 21, 0.9);
          scene.addTrauma(0.12);
          triggerHitStopMs(40);
          break;
        }

        case 'DashBurst': {
          const backX = evt.x - evt.dirX * 1.6;
          const backZ = evt.z - evt.dirZ * 1.6;
          spawnBeamStreak({
            fromX: backX,
            fromZ: backZ,
            toX: evt.x,
            toZ: evt.z,
            y: 0.85,
            width: 0.22,
            color: 0x7dd3fc,
            duration: 0.2,
          });
          burstSparks(7, evt.x, 0.65, evt.z, 0xbae6fd);
          break;
        }

        case 'PoiseBreak': {
          spawnRing({
            x: evt.x,
            z: evt.z,
            startRadius: 0.4,
            endRadius: 3.0,
            color: 0xfacc15,
            duration: 0.42,
          });
          burstSparks(16, evt.x, 1.1, evt.z, 0xfbbf24);
          spawnCallout('STAGGERED!', evt.x, 2.35, evt.z, 0xfacc15, 20, 0.85);
          scene.addTrauma(juice.traumaPoiseBreak);
          triggerHitStopMs(juice.hitStopMsPoiseBreak);
          break;
        }

        case 'RiftExecute': {
          spawnPulseSphere({
            x: evt.x,
            y: 1.0,
            z: evt.z,
            startRadius: 0.5,
            endRadius: evt.radius,
            color: 0xfde047,
            duration: 0.38,
            startAlpha: 0.36,
          });
          spawnRing({
            x: evt.x,
            z: evt.z,
            startRadius: 0.45,
            endRadius: evt.radius,
            color: 0x38f2ff,
            duration: 0.42,
          });
          burstSparks(24, evt.x, 1.0, evt.z, 0xfde047);
          scene.addTrauma(0.3);
          triggerHitStopMs(juice.hitStopMsExecute);
          break;
        }

        case 'HeroDamaged': {
          entities.triggerHeroHitFlash();
          damageVignetteTimer = 0.26;
          burstSparks(10, evt.x, 1.1, evt.z, 0xef4444);
          spawnCallout(`-${Math.max(1, Math.round(evt.amount))}`, evt.x, 2.2, evt.z, 0xf87171, 19, 0.68);
          scene.addTrauma(juice.traumaHeroHit);
          triggerHitStopMs(28);
          break;
        }

        case 'FlaskUsed': {
          spawnRing({
            x: evt.x,
            y: 0.15,
            z: evt.z,
            startRadius: 0.4,
            endRadius: 2.0,
            color: 0x34d399,
            duration: 0.48,
            rise: 1.4,
          });
          burstMotes(14, evt.x, 0.4, evt.z, 0x34d399);
          spawnCallout(`+${Math.round(evt.healAmount)} HP`, evt.x, 2.25, evt.z, 0x34d399, 19, 0.85);
          break;
        }

        case 'EnemyDied': {
          entities.spawnDissolve(evt.entityId, evt.archetype, evt.x, evt.z);
          burstSparks(juice.particlesDeath, evt.x, 1.0, evt.z, evt.archetype === 'boss' ? 0xfacc15 : 0xf97316);
          scene.addTrauma(0.1);
          break;
        }

        case 'ShardCollected': {
          burstMotes(6, evt.x, 0.8, evt.z, 0xfacc15);
          break;
        }

        case 'LevelUp': {
          spawnLightPillar(evt.x, evt.z, 0xfde047, 0.65);
          spawnRing({
            x: evt.x,
            z: evt.z,
            startRadius: 0.5,
            endRadius: 3.4,
            color: 0x38f2ff,
            duration: 0.55,
          });
          burstMotes(20, evt.x, 0.5, evt.z, 0xfacc15);
          spawnCallout(`LEVEL ${evt.newLevel}!`, evt.x, 2.6, evt.z, 0xfde047, 23, 1.05);
          break;
        }

        case 'ShrineUnlocked': {
          spawnLightPillar(evt.x, evt.z, 0x38f2ff, 0.75);
          spawnRing({
            x: evt.x,
            z: evt.z,
            startRadius: 0.6,
            endRadius: 4.0,
            color: 0x38f2ff,
            duration: 0.55,
          });
          burstMotes(16, evt.x, 0.8, evt.z, 0x67e8f9);
          scene.addTrauma(0.1);
          break;
        }

        case 'ShrinePicked': {
          spawnRing({
            x: evt.x,
            z: evt.z,
            startRadius: 0.5,
            endRadius: 3.6,
            color: 0xfde047,
            duration: 0.5,
          });
          burstMotes(16, evt.x, 1.0, evt.z, 0xfde047);
          break;
        }

        case 'GateOpened': {
          spawnRing({
            x: 0,
            z: evt.z,
            startRadius: 0.8,
            endRadius: 4.8,
            color: 0x38f2ff,
            duration: 0.55,
          });
          burstMotes(16, 0, 1.5, evt.z, 0x38f2ff);
          scene.addTrauma(0.1);
          break;
        }

        case 'BossPhaseShift': {
          spawnRing({
            x: evt.x,
            z: evt.z,
            startRadius: 0.8,
            endRadius: 9.5,
            color: 0xff2d44,
            duration: 0.65,
          });
          spawnRing({
            x: evt.x,
            y: 0.25,
            z: evt.z,
            startRadius: 0.5,
            endRadius: 6.5,
            color: 0xfacc15,
            duration: 0.52,
          });
          burstSparks(28, evt.x, 1.4, evt.z, 0xff2d44);
          spawnCallout('PHASE II', evt.x, 3.2, evt.z, 0xff4d6d, 24, 1.15);
          scene.addTrauma(juice.traumaBossSlam);
          triggerHitStopMs(juice.hitStopMsBossPhase);
          break;
        }

        case 'BossDefeated': {
          spawnPulseSphere({
            x: evt.x,
            y: 1.5,
            z: evt.z,
            startRadius: 0.8,
            endRadius: 11.5,
            color: 0xfde047,
            duration: 0.85,
            startAlpha: 0.45,
          });
          spawnRing({
            x: evt.x,
            z: evt.z,
            startRadius: 0.8,
            endRadius: 12.0,
            color: 0x38f2ff,
            duration: 0.85,
          });
          burstSparks(juice.particlesBossDefeat, evt.x, 1.4, evt.z, 0xfde047);
          scene.addTrauma(0.35);
          triggerHitStopMs(90);
          break;
        }

        case 'ZoneEntered':
          break;
      }
    },

    update(dtSeconds, snapshot): void {
      elapsedSec += dtSeconds;
      const reducedMotion = accessibility.getState().reducedMotion;

      // ── 1. Update Main Rift Tether Beam (Hero <-> Riftblade) ────────────
      const heroPos = entities.getHeroVisualPosition() ?? {
        x: snapshot.hero.x,
        y: snapshot.hero.y,
        z: snapshot.hero.z,
      };
      const bladePos = entities.getBladeVisualPosition() ?? {
        x: snapshot.blade.x,
        y: snapshot.blade.y,
        z: snapshot.blade.z,
      };

      const bladeOut = snapshot.blade.state !== 'Stowed';
      mainTetherMesh.visible = bladeOut;
      if (bladeOut) {
        const ax = heroPos.x;
        const ay = heroPos.y + 1.05;
        const az = heroPos.z;
        const bx = bladePos.x;
        const by = snapshot.blade.state === 'Planted' ? 0.95 : bladePos.y + 0.85;
        const bz = bladePos.z;

        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz) || 1;
        const perpX = -dz / len;
        const perpZ = dx / len;

        for (let i = 0; i < TETHER_POINTS; i++) {
          const u = i / (TETHER_POINTS - 1);
          const env = Math.sin(u * Math.PI);
          const wave = reducedMotion ? 0 : Math.sin(u * 11 - elapsedSec * 14) * 0.14 * env;
          const sag = Math.sin(u * Math.PI) * 0.16;
          mainTetherPoints[i * 3] = ax + dx * u + perpX * wave;
          mainTetherPoints[i * 3 + 1] = ay + (by - ay) * u + sag;
          mainTetherPoints[i * 3 + 2] = az + dz * u + perpZ * wave;
        }
        mainTetherGeo.setPoints(mainTetherPoints);
        mainTetherMat.alpha = snapshot.blade.state === 'Recalling' ? 0.96 : 0.78 + 0.12 * Math.sin(elapsedSec * 9);
      }

      // ── 2. Update Enemy Tether Threads (Riftblade/Hero <-> Tethered Foes)
      const anchorX = bladeOut ? bladePos.x : heroPos.x;
      const anchorY = bladeOut ? 0.9 : heroPos.y + 1.05;
      const anchorZ = bladeOut ? bladePos.z : heroPos.z;
      let tetherIdx = 0;

      for (const enemy of snapshot.enemies) {
        if (!enemy.tethered || tetherIdx >= MAX_ENEMY_TETHERS) continue;
        const tSlot = enemyTethers[tetherIdx++]!;
        const ePos = entities.getEntityVisualPosition(enemy.id) ?? {
          x: enemy.x,
          y: enemy.y,
          z: enemy.z,
        };
        const ex = ePos.x;
        const ey = ePos.y + 1.05;
        const ez = ePos.z;

        for (let i = 0; i < ENEMY_TETHER_POINTS; i++) {
          const u = i / (ENEMY_TETHER_POINTS - 1);
          const arc = Math.sin(u * Math.PI) * 0.35;
          tSlot.points[i * 3] = anchorX + (ex - anchorX) * u;
          tSlot.points[i * 3 + 1] = anchorY + (ey - anchorY) * u + arc;
          tSlot.points[i * 3 + 2] = anchorZ + (ez - anchorZ) * u;
        }
        tSlot.geo.setPoints(tSlot.points);
        tSlot.mesh.visible = true;
      }
      for (let i = tetherIdx; i < MAX_ENEMY_TETHERS; i++) {
        enemyTethers[i]!.mesh.visible = false;
      }

      // ── 3. Sync Ground Attack Telegraphs (`y = 0.04`) ───────────────────
      const liveIds = new Set<number>();
      for (const t of snapshot.telegraphs) {
        liveIds.add(t.id);
        let entry = telegraphNodes.get(t.id);
        if (
          !entry ||
          entry.shape !== t.shape ||
          (t.shape === 'cone' && Math.abs(entry.angleRad - t.angleRad) > 0.05)
        ) {
          if (entry) {
            destroyTelegraphEntry(entry);
          }
          entry = createTelegraphEntry(t);
          telegraphNodes.set(t.id, entry);
        }

        const p = Math.max(0.06, Math.min(1, t.progress));
        const pulse = t.danger ? 0.5 + 0.5 * Math.sin(elapsedSec * 28) : 0;
        const outerColor = t.danger ? 0xff2244 : 0xf97316;
        const innerColor = t.danger ? 0xff385c : 0xff6b35;

        entry.outerMat.baseColor = outerColor;
        entry.innerMat.baseColor = innerColor;
        entry.root.position.set(t.x, 0.04, t.z);
        entry.root.rotation.set(0, t.yaw, 0);

        if (t.shape === 'circle') {
          const r = Math.max(0.2, t.radius);
          entry.outerMesh.scale.set(r, 0.16, r);
          entry.innerMesh.scale.set(r * p, 1, r * p);
          entry.outerMat.alpha = t.danger ? 0.8 + 0.18 * pulse : 0.72;
          entry.innerMat.alpha = t.danger ? 0.36 + 0.2 * pulse : 0.16 + 0.26 * p;
        } else if (t.shape === 'cone') {
          const r = Math.max(0.2, t.radius);
          entry.outerMesh.scale.set(r, 1, r);
          entry.innerMesh.scale.set(r * p, 1, r * p);
          entry.outerMat.alpha = t.danger ? 0.34 + 0.2 * pulse : 0.2;
          entry.innerMat.alpha = t.danger ? 0.52 + 0.24 * pulse : 0.24 + 0.34 * p;
        } else {
          // 'line'
          const w = Math.max(0.2, t.width);
          const l = Math.max(0.4, t.length);
          entry.outerMesh.position.set(0, 0, l * 0.5);
          entry.outerMesh.scale.set(w, l, 1);
          entry.innerMesh.position.set(0, 0.008, l * 0.5 * p);
          entry.innerMesh.scale.set(w * 0.84, l * p, 1);
          entry.outerMat.alpha = t.danger ? 0.34 + 0.18 * pulse : 0.2;
          entry.innerMat.alpha = t.danger ? 0.56 + 0.22 * pulse : 0.25 + 0.35 * p;
        }
      }

      for (const [id, entry] of telegraphNodes) {
        if (!liveIds.has(id)) {
          destroyTelegraphEntry(entry);
          telegraphNodes.delete(id);
        }
      }

      // ── 4. Step Transient 3D Effects ────────────────────────────────────
      for (let i = transients.length - 1; i >= 0; i--) {
        const fx = transients[i]!;
        fx.age += dtSeconds;
        const t = Math.min(1, fx.age / fx.duration);
        fx.updateFn(t, dtSeconds);
        if (fx.age >= fx.duration) {
          fx.node.removeFromParent();
          if (!fx.node.destroyed) {
            fx.node.destroy({ children: true });
          }
          for (const m of fx.materials) {
            m.destroy();
          }
          for (const g of fx.ownedGeometries) {
            g.destroy();
          }
          transients.splice(i, 1);
        }
      }

      // ── 5. Step Screen-Edge Vignettes (Chrono-Break & Damage) ───────────
      if (snapshot.chrono.active && snapshot.flow === 'Playing') {
        chronoVignette.visible = true;
        chronoVignette.alpha = Math.min(0.85, 0.35 + snapshot.chrono.remainingRatio * 0.5);
      } else {
        chronoVignette.alpha = Math.max(0, chronoVignette.alpha - dtSeconds * 4.5);
        chronoVignette.visible = chronoVignette.alpha > 0.01;
      }

      if (damageVignetteTimer > 0) {
        damageVignetteTimer = Math.max(0, damageVignetteTimer - dtSeconds);
        damageVignette.visible = true;
        damageVignette.alpha = (damageVignetteTimer / 0.26) * 0.85;
      } else {
        damageVignette.visible = false;
        damageVignette.alpha = 0;
      }

      // ── 6. Step Floating World Damage Callouts ──────────────────────────
      for (let i = callouts.length - 1; i >= 0; i--) {
        const c = callouts[i]!;
        c.age += dtSeconds;
        const t = Math.min(1, c.age / c.duration);
        // Clean smooth fade out in second half (no bounce/shake!)
        c.label.alpha = t < 0.45 ? 1 : Math.max(0, 1 - (t - 0.45) / 0.55);
        if (c.age >= c.duration) {
          calloutLayer.untrack(c.id, true);
          callouts.splice(i, 1);
        }
      }
      calloutLayer.update(view3d);
    },

    consumeHitStop(dtSeconds): boolean {
      if (hitStopRemainingSec <= 0) return false;
      hitStopRemainingSec = Math.max(0, hitStopRemainingSec - dtSeconds);
      return true;
    },

    clearTransients(): void {
      hitStopRemainingSec = 0;
      damageVignetteTimer = 0;
      chronoVignette.alpha = 0;
      chronoVignette.visible = false;
      damageVignette.alpha = 0;
      damageVignette.visible = false;
      burstParticles.clear();
      moteParticles.clear();
      for (const fx of transients) {
        fx.node.removeFromParent();
        if (!fx.node.destroyed) fx.node.destroy({ children: true });
        for (const m of fx.materials) m.destroy();
        for (const g of fx.ownedGeometries) g.destroy();
      }
      transients.length = 0;
      for (const c of callouts) {
        calloutLayer.untrack(c.id, true);
      }
      callouts.length = 0;
    },

    dispose(): void {
      this.clearTransients();
      for (const entry of telegraphNodes.values()) {
        destroyTelegraphEntry(entry);
      }
      telegraphNodes.clear();
      unsubBurstParticles();
      unsubMoteParticles();
      unsubResize();
      calloutLayer.clear(true);
      calloutLayer.removeFromParent();
      calloutLayer.destroy({ children: true });
      overlayLayer.removeFromParent();
      overlayLayer.destroy({ children: true });
      vfxRoot.removeFromParent();
      if (!vfxRoot.destroyed) {
        vfxRoot.destroy({ children: true });
      }
      for (const g of sharedGeos) {
        g.destroy();
      }
      for (const m of sharedMats) {
        m.destroy();
      }
    },
  };
}
