import { PIXI, type AccessibilityController } from 'brought/render';
import {
  PIXI3D,
  PIXI3DExtras,
  createChaseCamera3D,
  unprojectPointerToRay3,
  type BroughtRenderer3D,
  type ChaseCamera3DHandle,
} from 'brought/render3d';
import { GAME_TUNING, type ViewStateSnapshot } from '../sim/index.ts';
import type { RiftbladeAssets } from './assets.ts';

export interface CitadelSceneHandle {
  readonly environmentRoot: PIXI3D.Container3D;
  readonly cameraRig: ChaseCamera3DHandle;
  readonly sun: PIXI3D.DirectionalLight;
  update(
    dtSeconds: number,
    snapshot: ViewStateSnapshot,
    heroVisualPos?: { readonly x: number; readonly y: number; readonly z: number } | null,
  ): void;
  addTrauma(amount: number): void;
  cutToHero(x: number, y: number, z: number): void;
  setAimCallback(callback: ((x: number, z: number) => void) | null): void;
  dispose(): void;
}

interface BrazierFlameEntry {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly light: PIXI3D.PointLight | null;
  readonly core: PIXI3D.Mesh3D;
  readonly phase: number;
}

export function createCitadelScene(options: {
  readonly renderer: BroughtRenderer3D;
  readonly assets: RiftbladeAssets;
  readonly accessibility: AccessibilityController;
}): CitadelSceneHandle {
  const { renderer, assets, accessibility } = options;
  const { view3d, world3d, background2d } = renderer;

  // ── 1. Warm Sunlit Sky Gradient Backdrop (`background2d`) ───────────────
  const skyGraphic = new PIXI.Graphics({ label: 'citadel_sky_backdrop' });
  skyGraphic.eventMode = 'none';
  background2d.addChild(skyGraphic);

  const redrawSky = (width: number, height: number): void => {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const gradient = new PIXI.FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0, y: h },
      colorStops: [
        { offset: 0, color: 0x5692cf },
        { offset: 0.42, color: 0x9ec7e8 },
        { offset: 0.78, color: 0xf1d9b5 },
        { offset: 1, color: 0xdfbe92 },
      ],
      textureSpace: 'global',
    });
    skyGraphic.clear().rect(0, 0, w, h).fill(gradient);
  };
  redrawSky(renderer.width, renderer.height);
  const unsubResize = renderer.onResize(redrawSky);

  // Configure sunlit atmospheric fog & environment fill on View3D
  view3d.toneMapping = 'aces';
  view3d.exposure = 1.06;
  view3d.shadowQuality = 'medium';
  view3d.shadowFilter = 'pcf';
  view3d.environment = {
    skyColor: 0xcbe4ff,
    groundColor: 0x8f714a,
    intensity: 0.85,
  };
  view3d.fog = {
    type: 'linear',
    color: 0xe8d5b8,
    near: 38,
    far: 112,
  };
  view3d.camera.fov = 46;
  view3d.camera.near = 0.25;
  view3d.camera.far = 220;

  // Mount ALL 3D environment objects inside `renderer.world3d` (NEVER clear `view3d.root`!).
  const environmentRoot = new PIXI3D.Container3D({ label: 'citadel_environment' });
  world3d.addChild(environmentRoot);

  // ── 2. Golden-Hour Sun & Sky Fill Lighting ──────────────────────────────
  const sun = new PIXI3D.DirectionalLight({
    color: 0xfff0d2,
    intensity: 3.15,
    castShadow: true,
    shadow: {
      cascades: 2,
      maxDistance: 58,
      lambda: 0.6,
      bias: 0.0012,
      normalBias: 0.024,
    },
    position: { x: 18, y: 28, z: 16 },
  });
  sun.lookAt({ x: 0, y: 0, z: -24 });
  environmentRoot.addChild(sun);

  const skyFill = new PIXI3D.AmbientLight({
    color: 0x9ec5f8,
    intensity: 0.34,
  });
  environmentRoot.addChild(skyFill);

  // ── 3. Shared Procedural Materials & Geometries for Citadel Masonry ─────
  const ownedGeometries: PIXI3D.Geometry3D[] = [];
  const ownedMaterials: PIXI3D.BaseMaterial3D[] = [];

  const trackGeo = <T extends PIXI3D.Geometry3D>(geo: T): T => {
    ownedGeometries.push(geo);
    return geo;
  };
  const trackMat = <T extends PIXI3D.BaseMaterial3D>(mat: T): T => {
    ownedMaterials.push(mat);
    return mat;
  };

  const plinthMat = trackMat(
    new PIXI3D.Material3D({
      baseColor: 0x9d8667,
      roughness: 0.92,
      metallic: 0.04,
    }),
  );
  const curbMat = trackMat(
    new PIXI3D.Material3D({
      baseColor: 0xb7a07e,
      roughness: 0.85,
      metallic: 0.06,
    }),
  );
  const bronzeInlayMat = trackMat(
    new PIXI3D.Material3D({
      baseColor: 0xb98d48,
      roughness: 0.36,
      metallic: 0.72,
    }),
  );
  const arcaneInlayMat = trackMat(
    new PIXI3D.Material3D({
      baseColor: 0x164e63,
      roughness: 0.3,
      metallic: 0.25,
      emissive: { color: 0x22d3ee, strength: 0.85 },
    }),
  );
  const sanctumInlayMat = trackMat(
    new PIXI3D.Material3D({
      baseColor: 0x3b1742,
      roughness: 0.28,
      metallic: 0.3,
      emissive: { color: 0x38bdf8, strength: 1.15 },
    }),
  );
  const flameCoreMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0xffb347,
      alphaMode: 'blend',
      alpha: 0.9,
      fog: false,
    }),
  );

  const makeFloorMaterial = (width: number, depth: number, tint: number): PIXI3D.Material3D =>
    trackMat(
      new PIXI3D.Material3D({
        baseColor: tint,
        baseColorTexture: assets.floorTexture,
        uvTransform: new PIXI.Matrix().scale(width / 4.2, depth / 4.2),
        roughness: 0.88,
        metallic: 0.04,
      }),
    );

  // Subtle sunlit sea-of-clouds / lower basin floor far below the sunken citadel
  const basinGeo = trackGeo(new PIXI3D.PlaneGeometry({ width: 220, height: 260 }));
  const basinMat = trackMat(
    new PIXI3D.Material3D({
      baseColor: 0xd9bf98,
      roughness: 1,
      metallic: 0,
    }),
  );
  const basinMesh = new PIXI3D.Mesh3D({
    geometry: basinGeo,
    material: basinMat,
    position: { x: 0, y: -5.8, z: -38 },
    rotation: { x: -Math.PI / 2, y: 0, z: 0 },
    castShadow: false,
    receiveShadow: false,
    label: 'citadel_basin',
  });
  environmentRoot.addChild(basinMesh);

  // Helper to build a raised stone curb rail
  const curbGeoUnit = trackGeo(new PIXI3D.CubeGeometry({ width: 1, height: 0.34, depth: 1 }));
  const addCurb = (x: number, z: number, w: number, d: number): void => {
    const curb = new PIXI3D.Mesh3D({
      geometry: curbGeoUnit,
      material: curbMat,
      position: { x, y: 0.14, z },
      scale: { x: w, y: 1, z: d },
      castShadow: false,
      receiveShadow: true,
    });
    environmentRoot.addChild(curb);
  };

  const arena = GAME_TUNING.arena;
  const zoneTintById: Record<string, number> = {
    causeway: 0xfff5e4,
    cloister: 0xf4e8d4,
    sanctum: 0xe6dfd3,
  };

  // ── 4. Build All 3 Courtyard Zones + Mosaic Rings + Plinths ─────────────
  for (const zone of arena.zones) {
    const width = zone.maxX - zone.minX;
    const depth = zone.maxZ - zone.minZ;
    const cx = (zone.minX + zone.maxX) * 0.5;
    const cz = (zone.minZ + zone.maxZ) * 0.5;

    // Walkable stone flagstone floor (`castShadow: false, receiveShadow: true`)
    const floorGeo = trackGeo(new PIXI3D.PlaneGeometry({ width: width + 1.2, height: depth + 1.2 }));
    const floorMat = makeFloorMaterial(width + 1.2, depth + 1.2, zoneTintById[zone.id] ?? 0xfff5e4);
    const floor = new PIXI3D.Mesh3D({
      geometry: floorGeo,
      material: floorMat,
      position: { x: cx, y: 0, z: cz },
      rotation: { x: -Math.PI / 2, y: 0, z: 0 },
      castShadow: false,
      receiveShadow: true,
      label: `floor_${zone.id}`,
    });
    environmentRoot.addChild(floor);

    // Supporting sandstone cliff plinth underneath courtyard
    const plinthGeo = trackGeo(
      new PIXI3D.CubeGeometry({ width: width + 2.2, height: 5.8, depth: depth + 2.2 }),
    );
    const plinth = new PIXI3D.Mesh3D({
      geometry: plinthGeo,
      material: plinthMat,
      position: { x: cx, y: -2.93, z: cz },
      castShadow: false,
      receiveShadow: true,
      label: `plinth_${zone.id}`,
    });
    environmentRoot.addChild(plinth);

    // Inlaid bronze + arcane mosaic arena rings at center of each courtyard
    const outerRadius = zone.id === 'sanctum' ? 6.8 : zone.id === 'cloister' ? 5.2 : 4.2;
    const outerRingGeo = trackGeo(
      new PIXI3D.TorusGeometry({ radius: outerRadius, tube: 0.24, radialSegments: 8, tubularSegments: 48 }),
    );
    const outerRing = new PIXI3D.Mesh3D({
      geometry: outerRingGeo,
      material: bronzeInlayMat,
      position: { x: zone.centerX, y: 0.015, z: zone.centerZ },
      scale: { x: 1, y: 0.08, z: 1 },
      castShadow: false,
      receiveShadow: true,
    });
    environmentRoot.addChild(outerRing);

    const innerRingGeo = trackGeo(
      new PIXI3D.TorusGeometry({
        radius: outerRadius * 0.62,
        tube: 0.14,
        radialSegments: 8,
        tubularSegments: 40,
      }),
    );
    const innerRing = new PIXI3D.Mesh3D({
      geometry: innerRingGeo,
      material: zone.id === 'sanctum' ? sanctumInlayMat : arcaneInlayMat,
      position: { x: zone.centerX, y: 0.02, z: zone.centerZ },
      scale: { x: 1, y: 0.08, z: 1 },
      castShadow: false,
      receiveShadow: false,
    });
    environmentRoot.addChild(innerRing);

    // Low perimeter stone curbs (leaving openings where bridges connect)
    addCurb(zone.minX - 0.55, cz, 0.7, depth + 1.4);
    addCurb(zone.maxX + 0.55, cz, 0.7, depth + 1.4);

    if (zone.id === 'causeway') {
      // Closed south edge curb
      addCurb(cx, zone.maxZ + 0.55, width + 1.8, 0.7);
      // North edge curbs flanking Causeway->Cloister bridge (x in [-3.8, 3.8])
      const sideW = Math.max(0.5, zone.maxX - 3.8);
      addCurb(zone.minX + sideW * 0.5 - 0.3, zone.minZ - 0.45, sideW + 0.6, 0.7);
      addCurb(zone.maxX - sideW * 0.5 + 0.3, zone.minZ - 0.45, sideW + 0.6, 0.7);
    } else if (zone.id === 'cloister') {
      // South curbs flanking bridge from Causeway
      const southSideW = Math.max(0.5, zone.maxX - 3.8);
      addCurb(zone.minX + southSideW * 0.5 - 0.3, zone.maxZ + 0.45, southSideW + 0.6, 0.7);
      addCurb(zone.maxX - southSideW * 0.5 + 0.3, zone.maxZ + 0.45, southSideW + 0.6, 0.7);
      // North curbs flanking bridge to Sanctum (x in [-4.2, 4.2])
      const northSideW = Math.max(0.5, zone.maxX - 4.2);
      addCurb(zone.minX + northSideW * 0.5 - 0.3, zone.minZ - 0.45, northSideW + 0.6, 0.7);
      addCurb(zone.maxX - northSideW * 0.5 + 0.3, zone.minZ - 0.45, northSideW + 0.6, 0.7);
    } else {
      // Sanctum south curbs flanking bridge from Cloister
      const southSideW = Math.max(0.5, zone.maxX - 4.2);
      addCurb(zone.minX + southSideW * 0.5 - 0.3, zone.maxZ + 0.45, southSideW + 0.6, 0.7);
      addCurb(zone.maxX - southSideW * 0.5 + 0.3, zone.maxZ + 0.45, southSideW + 0.6, 0.7);
      // Closed north sanctum edge
      addCurb(cx, zone.minZ - 0.55, width + 1.8, 0.7);
    }

    // Perimeter modular sandstone `wall_ruin.glb` (4m wide) on West, East, and North edges.
    // Intentionally keep South edges open/low so the +Z angled chase camera is never blocked.
    for (let z = zone.minZ + 2.2; z <= zone.maxZ - 2.0; z += 4.2) {
      environmentRoot.addChild(
        assets.createStaticProp('wall_ruin', {
          position: { x: zone.minX - 1.35, y: 0, z },
          rotationY: Math.PI / 2,
          castShadow: true,
          receiveShadow: true,
        }),
      );
      environmentRoot.addChild(
        assets.createStaticProp('wall_ruin', {
          position: { x: zone.maxX + 1.35, y: 0, z },
          rotationY: -Math.PI / 2,
          castShadow: true,
          receiveShadow: true,
        }),
      );
    }

    // North perimeter walls (leaving clear gap at gates/bridges)
    const bridgeGapHalf = zone.id === 'sanctum' ? 0 : 4.5;
    for (let x = zone.minX + 2.0; x <= zone.maxX - 2.0; x += 4.0) {
      if (bridgeGapHalf > 0 && Math.abs(x) < bridgeGapHalf) continue;
      environmentRoot.addChild(
        assets.createStaticProp('wall_ruin', {
          position: { x, y: 0, z: zone.minZ - 1.35 },
          rotationY: 0,
          castShadow: true,
          receiveShadow: true,
        }),
      );
    }
  }

  // ── 5. Build Bridges Connecting Zones ───────────────────────────────────
  for (const bridge of arena.bridges) {
    const width = bridge.maxX - bridge.minX;
    const depth = bridge.maxZ - bridge.minZ;
    const cx = (bridge.minX + bridge.maxX) * 0.5;
    const cz = (bridge.minZ + bridge.maxZ) * 0.5;

    const bridgeFloorGeo = trackGeo(new PIXI3D.PlaneGeometry({ width: width + 0.6, height: depth + 0.8 }));
    const bridgeFloorMat = makeFloorMaterial(width + 0.6, depth + 0.8, 0xf2e4cc);
    const bridgeFloor = new PIXI3D.Mesh3D({
      geometry: bridgeFloorGeo,
      material: bridgeFloorMat,
      position: { x: cx, y: 0.004, z: cz },
      rotation: { x: -Math.PI / 2, y: 0, z: 0 },
      castShadow: false,
      receiveShadow: true,
      label: `bridge_${bridge.fromZone}_${bridge.toZone}`,
    });
    environmentRoot.addChild(bridgeFloor);

    const viaductGeo = trackGeo(new PIXI3D.CubeGeometry({ width: width + 0.8, height: 4.5, depth: depth + 0.6 }));
    const viaduct = new PIXI3D.Mesh3D({
      geometry: viaductGeo,
      material: plinthMat,
      position: { x: cx, y: -2.28, z: cz },
      castShadow: false,
      receiveShadow: true,
    });
    environmentRoot.addChild(viaduct);

    // Bridge side stone curbs
    addCurb(bridge.minX - 0.35, cz, 0.55, depth + 0.4);
    addCurb(bridge.maxX + 0.35, cz, 0.55, depth + 0.4);
  }

  // ── 6. Braziers with Warm Amber PointLights & Rising Ember Particles ────
  const brazierCoords: readonly { readonly x: number; readonly z: number; readonly lit: boolean }[] = [
    // Zone 0 Causeway
    { x: -9.5, z: 8.2, lit: true },
    { x: 9.5, z: 8.2, lit: true },
    { x: -4.4, z: -12.6, lit: true },
    { x: 4.4, z: -12.6, lit: true },
    // Bridge 0->1
    { x: -4.1, z: -18.0, lit: false },
    { x: 4.1, z: -18.0, lit: false },
    // Zone 1 Cloister
    { x: -11.4, z: -24.0, lit: true },
    { x: 11.4, z: -24.0, lit: true },
    { x: -4.8, z: -46.5, lit: true },
    { x: 4.8, z: -46.5, lit: true },
    // Zone 2 Sanctum
    { x: -13.2, z: -58.2, lit: true },
    { x: 13.2, z: -58.2, lit: true },
    { x: -13.2, z: -81.8, lit: true },
    { x: 13.2, z: -81.8, lit: true },
  ];

  const flameGeo = trackGeo(new PIXI3D.IcosahedronGeometry({ radius: 0.22, detail: 0 }));
  const braziers: BrazierFlameEntry[] = [];

  for (let i = 0; i < brazierCoords.length; i++) {
    const pos = brazierCoords[i]!;
    environmentRoot.addChild(
      assets.createStaticProp('brazier', {
        position: { x: pos.x, y: 0, z: pos.z },
        castShadow: true,
        receiveShadow: true,
      }),
    );

    const core = new PIXI3D.Mesh3D({
      geometry: flameGeo,
      material: flameCoreMat,
      position: { x: pos.x, y: 1.56, z: pos.z },
      castShadow: false,
      receiveShadow: false,
    });
    environmentRoot.addChild(core);

    let light: PIXI3D.PointLight | null = null;
    if (pos.lit) {
      light = new PIXI3D.PointLight({
        color: 0xff9a3c,
        intensity: 6.4,
        range: 9.5,
        position: { x: pos.x, y: 2.05, z: pos.z },
      });
      environmentRoot.addChild(light);
    }

    braziers.push({
      x: pos.x,
      y: 1.62,
      z: pos.z,
      light,
      core,
      phase: i * 1.37,
    });
  }

  // Rising ember burst pool (`autoUpdate: false`, stepped by `assets.scheduler`)
  const emberParticles = new PIXI3DExtras.ParticleSystem3D({
    texture: assets.particleTexture,
    autoUpdate: false,
    blendMode: 'add',
    capacity: 220,
    emitRate: 0,
    shape: new PIXI3DExtras.ConeShape({ angle: 18, radius: 0.2 }),
    life: [0.7, 1.4],
    speed: [0.7, 1.5],
    size: [0.16, 0.28],
    sizeEnd: 0.02,
    alpha: 0.85,
    alphaEnd: 0,
    color: 0xffc864,
    colorEnd: 0xe64815,
    gravity: -0.6,
    drag: 0.8,
  });
  environmentRoot.addChild(emberParticles);
  const unsubEmbers = assets.scheduler.register(emberParticles);

  // ── 7. Stylized Mediterranean Cypress, Canopy Trees & Rock Clusters ─────
  const cypressPlacements: readonly [number, number, number, number][] = [
    [-13.8, 6.0, 0.4, 1.15],
    [13.8, 5.5, 1.2, 1.08],
    [-14.2, -7.0, 2.1, 1.25],
    [14.2, -6.5, 0.9, 1.18],
    [-16.2, -26.5, 1.7, 1.2],
    [16.2, -27.0, 2.6, 1.28],
    [-16.4, -42.5, 0.5, 1.15],
    [16.4, -43.0, 2.0, 1.22],
    [-18.2, -62.0, 0.8, 1.35],
    [18.2, -62.0, 2.4, 1.35],
    [-18.0, -79.0, 1.4, 1.3],
    [18.0, -79.0, 3.0, 1.3],
  ];
  for (const [x, z, rotY, scale] of cypressPlacements) {
    environmentRoot.addChild(
      assets.createStaticProp('tree_cypress', {
        position: { x, y: -0.35, z },
        rotationY: rotY,
        scale,
        castShadow: true,
        receiveShadow: true,
      }),
    );
  }

  const canopyPlacements: readonly [number, number, number, number][] = [
    [-14.6, -13.5, 0.7, 1.15],
    [14.6, -13.5, 2.2, 1.15],
    [-16.8, -35.0, 1.1, 1.22],
    [16.8, -35.0, 2.9, 1.22],
    [-18.5, -70.5, 0.3, 1.3],
    [18.5, -70.5, 2.1, 1.3],
    [-10.5, -87.5, 1.6, 1.28],
    [10.5, -87.5, 0.4, 1.28],
  ];
  for (const [x, z, rotY, scale] of canopyPlacements) {
    environmentRoot.addChild(
      assets.createStaticProp('tree_canopy', {
        position: { x, y: -0.4, z },
        rotationY: rotY,
        scale,
        castShadow: true,
        receiveShadow: true,
      }),
    );
  }

  const rockPlacements: readonly [number, number, number, number][] = [
    [-12.8, 10.6, 0.3, 1.2],
    [12.8, 10.6, 2.4, 1.2],
    [-13.5, -1.5, 1.1, 1.05],
    [13.5, -1.5, 2.7, 1.1],
    [-15.2, -21.5, 0.8, 1.25],
    [15.2, -21.5, 2.1, 1.25],
    [-15.4, -48.5, 1.5, 1.3],
    [15.4, -48.5, 0.2, 1.3],
    [-17.4, -56.2, 2.6, 1.4],
    [17.4, -56.2, 1.0, 1.4],
    [0, -87.2, 0.0, 1.55],
  ];
  for (const [x, z, rotY, scale] of rockPlacements) {
    environmentRoot.addChild(
      assets.createStaticProp('rock_cluster', {
        position: { x, y: -0.25, z },
        rotationY: rotY,
        scale,
        castShadow: true,
        receiveShadow: true,
      }),
    );
  }

  // ── 8. Subtle Ground Aim Reticle (Mouse Aim Mode) ───────────────────────
  const reticleGeo = trackGeo(
    new PIXI3D.TorusGeometry({ radius: 0.42, tube: 0.045, radialSegments: 8, tubularSegments: 24 }),
  );
  const reticleMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0x38f2ff,
      alphaMode: 'blend',
      alpha: 0.58,
      fog: false,
    }),
  );
  const aimReticle = new PIXI3D.Mesh3D({
    geometry: reticleGeo,
    material: reticleMat,
    position: { x: 0, y: 0.035, z: 0 },
    scale: { x: 1, y: 0.2, z: 1 },
    castShadow: false,
    receiveShadow: false,
    visible: false,
    label: 'aim_reticle',
  });
  environmentRoot.addChild(aimReticle);

  // ── 9. Chase Camera Rig (`createChaseCamera3D`) ─────────────────────────
  const spawn = arena.playerSpawn;
  const cameraRig = createChaseCamera3D({
    camera: view3d.camera,
    targetOffset: { x: 0, y: 1.0, z: 0 },
    distance: 14.4,
    minDistance: 10.5,
    maxDistance: 18.5,
    yaw: 0,
    pitch: 0.46,
    minPitch: 0.35,
    maxPitch: 1.15,
    positionDamping: 8.5,
    lookDamping: 11.5,
    traumaDecay: 2.2,
    shakeMaxOffset: 0.42,
    shakeScale: accessibility.getState().effectiveShakeScale,
    initialTarget: { x: spawn.x, y: spawn.y + 1.8, z: spawn.z - 2.5 },
  });
  cameraRig.cutTo({ x: spawn.x, y: spawn.y + 1.8, z: spawn.z - 2.5 });

  const unsubAccessibility = accessibility.onChange((state) => {
    cameraRig.setShakeScale(state.effectiveShakeScale);
  });

  // ── 10. Ground-Plane Mouse Raycast Aiming (`unprojectPointerToRay3`) ────
  const scratchRay = new PIXI3D.Ray();
  let aimCallback: ((x: number, z: number) => void) | null = null;
  let pointerActive = false;
  let pointerScreenX = 0;
  let pointerScreenY = 0;
  let lastFlow: ViewStateSnapshot['flow'] = 'Title';
  let mouseAimWorldX = spawn.x;
  let mouseAimWorldZ = spawn.z - 4;
  let hasValidMouseAim = false;

  const updateAimFromPointer = (clientX: number, clientY: number, emitNow: boolean): void => {
    const rect = renderer.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerScreenX = clientX - rect.left;
    pointerScreenY = clientY - rect.top;
    pointerActive = true;

    const ray = unprojectPointerToRay3(view3d, { x: pointerScreenX, y: pointerScreenY }, scratchRay);
    const dy = ray.direction.y;
    if (Math.abs(dy) < 1e-4) return;
    const t = -ray.origin.y / dy;
    if (t <= 0 || t > 180) return;

    mouseAimWorldX = ray.origin.x + ray.direction.x * t;
    mouseAimWorldZ = ray.origin.z + ray.direction.z * t;
    hasValidMouseAim = true;
    if (emitNow && lastFlow === 'Playing' && aimCallback) {
      aimCallback(mouseAimWorldX, mouseAimWorldZ);
    }
  };

  const onPointerMove = (e: PointerEvent): void => {
    updateAimFromPointer(e.clientX, e.clientY, true);
  };
  const onPointerDown = (e: PointerEvent): void => {
    updateAimFromPointer(e.clientX, e.clientY, true);
  };

  renderer.canvas.addEventListener('pointermove', onPointerMove);
  renderer.canvas.addEventListener('pointerdown', onPointerDown);

  let elapsedSec = 0;
  let emberAccum = 0;

  return {
    environmentRoot,
    cameraRig,
    sun,
    update(dtSeconds, snapshot, heroVisualPos): void {
      elapsedSec += dtSeconds;
      lastFlow = snapshot.flow;
      const reducedMotion = accessibility.getState().reducedMotion;

      const hx = heroVisualPos?.x ?? snapshot.hero.x;
      const hy = heroVisualPos?.y ?? snapshot.hero.y;
      const hz = heroVisualPos?.z ?? snapshot.hero.z;

      if (snapshot.flow === 'Title') {
        // Panoramic sunlit framing showing full Hero in foreground, Citadel ruins, Arch Gates & warm sky horizon
        const gentleYaw = reducedMotion ? 0 : Math.sin(elapsedSec * 0.22) * 0.12;
        cameraRig.setAngles(gentleYaw, 0.46);
        cameraRig.setDistance(14.4);
        cameraRig.setTarget({ x: hx, y: hy + 1.8, z: hz - 2.5 });
      } else {
        cameraRig.setAngles(0, snapshot.boss.active ? 0.86 : 0.84);
        cameraRig.setDistance(snapshot.boss.active ? 16.0 : 14.5);
        // Subtle northward anticipation in boss arena so Boss + telegraphs stay clearly framed
        const lookLeadZ = snapshot.boss.active ? -1.4 : -0.6;
        cameraRig.setTarget({ x: hx, y: hy, z: hz + lookLeadZ });
      }

      cameraRig.update(dtSeconds);

      // Re-project live mouse pointer while Hero & Camera move smoothly
      if (pointerActive && snapshot.flow === 'Playing') {
        const ray = unprojectPointerToRay3(view3d, { x: pointerScreenX, y: pointerScreenY }, scratchRay);
        const dy = ray.direction.y;
        if (Math.abs(dy) > 1e-4) {
          const t = -ray.origin.y / dy;
          if (t > 0 && t < 180) {
            mouseAimWorldX = ray.origin.x + ray.direction.x * t;
            mouseAimWorldZ = ray.origin.z + ray.direction.z * t;
            hasValidMouseAim = true;
            aimCallback?.(mouseAimWorldX, mouseAimWorldZ);
          }
        }
      }

      const showReticle =
        snapshot.flow === 'Playing' &&
        hasValidMouseAim &&
        snapshot.lastInputDevice !== 'gamepad';
      aimReticle.visible = showReticle;
      if (showReticle) {
        aimReticle.position.set(mouseAimWorldX, 0.035, mouseAimWorldZ);
      }

      // Subtle warm brazier flame flicker & rising embers near active player
      emberAccum += dtSeconds;
      const shouldEmitEmber = !reducedMotion && emberAccum >= 0.085;
      if (shouldEmitEmber) {
        emberAccum = 0;
      }

      for (const b of braziers) {
        const flicker = reducedMotion
          ? 1
          : 0.92 + 0.08 * Math.sin(elapsedSec * 7.4 + b.phase) * Math.cos(elapsedSec * 3.9 + b.phase * 1.7);
        b.core.scale.set(0.85 * flicker, 1.15 * flicker, 0.85 * flicker);
        if (b.light) {
          b.light.intensity = 6.2 * flicker;
        }
        if (shouldEmitEmber && Math.abs(b.z - hz) < 28) {
          emberParticles.spawn(1, { position: { x: b.x, y: b.y, z: b.z } });
        }
      }
    },
    addTrauma(amount: number): void {
      cameraRig.addTrauma(amount);
    },
    cutToHero(x: number, y: number, z: number): void {
      cameraRig.cutTo({ x, y, z: z - 0.6 });
    },
    setAimCallback(callback): void {
      aimCallback = callback;
    },
    dispose(): void {
      renderer.canvas.removeEventListener('pointermove', onPointerMove);
      renderer.canvas.removeEventListener('pointerdown', onPointerDown);
      unsubResize();
      unsubAccessibility();
      unsubEmbers();
      cameraRig.dispose();
      skyGraphic.removeFromParent();
      skyGraphic.destroy();
      environmentRoot.removeFromParent();
      environmentRoot.destroy({ children: true });
      for (const geo of ownedGeometries) {
        geo.destroy();
      }
      for (const mat of ownedMaterials) {
        mat.destroy();
      }
    },
  };
}
