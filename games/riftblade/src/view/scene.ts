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

function createSunkenBasinWaterTexture(): PIXI.Texture {
  if (typeof document === 'undefined') {
    return PIXI.Texture.WHITE;
  }
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return PIXI.Texture.WHITE;

  // Stylized sunlit Aegean azure-teal water base
  ctx.fillStyle = '#247f9e';
  ctx.fillRect(0, 0, size, size);

  // Soft layered sunlit caustic bands and shimmering teal ripples
  const bandColors = ['rgba(86, 198, 219, 0.22)', 'rgba(154, 232, 242, 0.16)', 'rgba(20, 96, 128, 0.24)'];
  for (let row = 0; row < 12; row++) {
    const y = (row / 12) * size;
    ctx.fillStyle = bandColors[row % bandColors.length]!;
    for (let col = 0; col < 4; col++) {
      const x = ((col * 64 + (row % 2) * 32) % size) - 18;
      ctx.beginPath();
      ctx.ellipse(x + 28, y + 10, 34, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Crisp subtle stylized wave highlights
  ctx.strokeStyle = 'rgba(218, 248, 255, 0.25)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const y = 16 + i * 32;
    const x = (i * 53) % (size - 40);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 18, y - 4, x + 36, y);
    ctx.stroke();
  }

  const tex = PIXI.Texture.from(canvas);
  tex.source.style.addressMode = 'repeat';
  tex.source.style.update();
  return tex;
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
        { offset: 0, color: 0x3f80c5 },
        { offset: 0.36, color: 0x7cb7e0 },
        { offset: 0.72, color: 0xbddce8 },
        { offset: 1, color: 0xe6d6bc },
      ],
      textureSpace: 'global',
    });
    skyGraphic.clear().rect(0, 0, w, h).fill(gradient);
  };
  redrawSky(renderer.width, renderer.height);
  const unsubResize = renderer.onResize(redrawSky);

  // Configure sunlit atmospheric fog & environment fill on View3D
  view3d.toneMapping = 'aces';
  view3d.exposure = 1.08;
  view3d.shadowQuality = 'medium';
  view3d.shadowFilter = 'pcf';
  view3d.environment = {
    skyColor: 0xcbe4ff,
    groundColor: 0x7d7258,
    intensity: 0.88,
  };
  view3d.fog = {
    type: 'linear',
    color: 0xbad9e6,
    near: 42,
    far: 136,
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
      baseColor: 0x9d8464,
      roughness: 0.9,
      metallic: 0.04,
    }),
  );
  const terraceTopMat = trackMat(
    new PIXI3D.Material3D({
      baseColor: 0xc7b18f,
      roughness: 0.86,
      metallic: 0.05,
    }),
  );
  const waterlineMat = trackMat(
    new PIXI3D.Material3D({
      baseColor: 0x4b6a72,
      roughness: 0.78,
      metallic: 0.08,
    }),
  );
  const foamRingMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0xc6f3fa,
      alphaMode: 'blend',
      alpha: 0.34,
      fog: true,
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

  // Stylized sunlit azure-teal sunken basin water/mist floor ~4.2m below the elevated causeways
  const basinWaterTexture = createSunkenBasinWaterTexture();
  const basinGeo = trackGeo(new PIXI3D.PlaneGeometry({ width: 320, height: 340 }));
  const basinMat = trackMat(
    new PIXI3D.Material3D({
      baseColor: 0x5cc4dc,
      baseColorTexture: basinWaterTexture,
      uvTransform: new PIXI.Matrix().scale(26, 28),
      roughness: 0.28,
      metallic: 0.12,
    }),
  );
  const basinMesh = new PIXI3D.Mesh3D({
    geometry: basinGeo,
    material: basinMat,
    position: { x: 0, y: -4.2, z: -42 },
    rotation: { x: -Math.PI / 2, y: 0, z: 0 },
    castShadow: false,
    receiveShadow: true,
    label: 'citadel_sunken_basin',
  });
  environmentRoot.addChild(basinMesh);

  // Reusable architectural buttress & waterline trim blocks
  const buttressGeo = trackGeo(new PIXI3D.CubeGeometry({ width: 1.5, height: 4.5, depth: 1.5 }));
  const addButtress = (x: number, z: number): void => {
    const rib = new PIXI3D.Mesh3D({
      geometry: buttressGeo,
      material: plinthMat,
      position: { x, y: -2.28, z },
      castShadow: false,
      receiveShadow: true,
    });
    environmentRoot.addChild(rib);
  };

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

    // Elevated sandstone stepped terrace plinth & skirt walls descending into the azure basin
    // 1. Upper overhanging cornice / terrace shelf (also anchors perimeter trees/walls solidly)
    const upperTerraceGeo = trackGeo(
      new PIXI3D.CubeGeometry({ width: width + 8.6, height: 0.95, depth: depth + 5.2 }),
    );
    const upperTerrace = new PIXI3D.Mesh3D({
      geometry: upperTerraceGeo,
      material: terraceTopMat,
      position: { x: cx, y: -0.52, z: cz },
      castShadow: false,
      receiveShadow: true,
      label: `terrace_ledge_${zone.id}`,
    });
    environmentRoot.addChild(upperTerrace);

    // 2. Main stone skirt masonry descending into the sunken basin
    const plinthGeo = trackGeo(
      new PIXI3D.CubeGeometry({ width: width + 7.4, height: 3.7, depth: depth + 4.4 }),
    );
    const plinth = new PIXI3D.Mesh3D({
      geometry: plinthGeo,
      material: plinthMat,
      position: { x: cx, y: -2.65, z: cz },
      castShadow: false,
      receiveShadow: true,
      label: `plinth_${zone.id}`,
    });
    environmentRoot.addChild(plinth);

    // 3. Weathered wet-stone waterline base & pale turquoise foam edge
    const waterlineGeo = trackGeo(
      new PIXI3D.CubeGeometry({ width: width + 8.2, height: 0.72, depth: depth + 5.0 }),
    );
    const waterline = new PIXI3D.Mesh3D({
      geometry: waterlineGeo,
      material: waterlineMat,
      position: { x: cx, y: -4.15, z: cz },
      castShadow: false,
      receiveShadow: false,
    });
    environmentRoot.addChild(waterline);

    const foamGeo = trackGeo(
      new PIXI3D.PlaneGeometry({ width: width + 9.4, height: depth + 6.2 }),
    );
    const foam = new PIXI3D.Mesh3D({
      geometry: foamGeo,
      material: foamRingMat,
      position: { x: cx, y: -4.16, z: cz },
      rotation: { x: -Math.PI / 2, y: 0, z: 0 },
      castShadow: false,
      receiveShadow: false,
    });
    environmentRoot.addChild(foam);

    // 4. Vertical stone buttress ribs flanking west & east terrace faces
    for (let bz = zone.minZ + 2.0; bz <= zone.maxZ - 2.0; bz += 6.2) {
      addButtress(zone.minX - 4.15, bz);
      addButtress(zone.maxX + 4.15, bz);
    }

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

    // Elevated bridge deck skirt + twin sandstone bridge piers descending into the azure basin
    const bridgeDeckSkirtGeo = trackGeo(
      new PIXI3D.CubeGeometry({ width: width + 1.4, height: 1.05, depth: depth + 0.8 }),
    );
    const bridgeDeckSkirt = new PIXI3D.Mesh3D({
      geometry: bridgeDeckSkirtGeo,
      material: terraceTopMat,
      position: { x: cx, y: -0.55, z: cz },
      castShadow: false,
      receiveShadow: true,
    });
    environmentRoot.addChild(bridgeDeckSkirt);

    const pierGeo = trackGeo(
      new PIXI3D.CubeGeometry({ width: width + 0.6, height: 3.8, depth: 2.2 }),
    );
    const pier = new PIXI3D.Mesh3D({
      geometry: pierGeo,
      material: plinthMat,
      position: { x: cx, y: -2.6, z: cz },
      castShadow: false,
      receiveShadow: true,
    });
    environmentRoot.addChild(pier);

    const pierFoamGeo = trackGeo(new PIXI3D.PlaneGeometry({ width: width + 2.2, height: 3.6 }));
    const pierFoam = new PIXI3D.Mesh3D({
      geometry: pierFoamGeo,
      material: foamRingMat,
      position: { x: cx, y: -4.16, z: cz },
      rotation: { x: -Math.PI / 2, y: 0, z: 0 },
      castShadow: false,
      receiveShadow: false,
    });
    environmentRoot.addChild(pierFoam);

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

  // ── 7b. Distant Elevated Sunken-Basin Terrace Islands, Ruin Columns & Rocks ─
  const islandSpecs: readonly {
    readonly x: number;
    readonly z: number;
    readonly w: number;
    readonly d: number;
    readonly topY: number;
    readonly columnKind: 'pillar_ruin' | 'pillar_broken';
    readonly hasCypress: boolean;
  }[] = [
    { x: -23.5, z: -2.0, w: 7.5, d: 9.0, topY: -2.2, columnKind: 'pillar_ruin', hasCypress: true },
    { x: 23.5, z: -1.5, w: 7.5, d: 8.5, topY: -2.1, columnKind: 'pillar_broken', hasCypress: true },
    { x: -22.5, z: -18.5, w: 6.5, d: 7.0, topY: -2.5, columnKind: 'pillar_broken', hasCypress: false },
    { x: 22.5, z: -18.0, w: 6.5, d: 7.0, topY: -2.4, columnKind: 'pillar_ruin', hasCypress: true },
    { x: -26.0, z: -36.0, w: 8.0, d: 10.0, topY: -2.0, columnKind: 'pillar_ruin', hasCypress: true },
    { x: 26.0, z: -35.5, w: 8.0, d: 10.0, topY: -2.0, columnKind: 'pillar_ruin', hasCypress: true },
    { x: -25.0, z: -53.5, w: 6.8, d: 7.5, topY: -2.3, columnKind: 'pillar_broken', hasCypress: false },
    { x: 25.0, z: -53.0, w: 6.8, d: 7.5, topY: -2.3, columnKind: 'pillar_broken', hasCypress: true },
    { x: -29.0, z: -72.0, w: 8.5, d: 11.0, topY: -1.8, columnKind: 'pillar_ruin', hasCypress: true },
    { x: 29.0, z: -72.0, w: 8.5, d: 11.0, topY: -1.8, columnKind: 'pillar_ruin', hasCypress: true },
    { x: -16.0, z: -94.0, w: 9.0, d: 7.5, topY: -1.6, columnKind: 'pillar_ruin', hasCypress: true },
    { x: 16.0, z: -94.0, w: 9.0, d: 7.5, topY: -1.6, columnKind: 'pillar_ruin', hasCypress: true },
  ];

  for (let i = 0; i < islandSpecs.length; i++) {
    const isl = islandSpecs[i]!;
    const h = isl.topY - -4.4;
    const islandPlinthGeo = trackGeo(new PIXI3D.CubeGeometry({ width: isl.w, height: h, depth: isl.d }));
    const islandPlinth = new PIXI3D.Mesh3D({
      geometry: islandPlinthGeo,
      material: plinthMat,
      position: { x: isl.x, y: -4.4 + h * 0.5, z: isl.z },
      castShadow: false,
      receiveShadow: true,
    });
    const capGeo = trackGeo(new PIXI3D.CubeGeometry({ width: isl.w + 0.6, height: 0.42, depth: isl.d + 0.6 }));
    const cap = new PIXI3D.Mesh3D({
      geometry: capGeo,
      material: terraceTopMat,
      position: { x: isl.x, y: isl.topY - 0.15, z: isl.z },
      castShadow: false,
      receiveShadow: true,
    });
    const islFoamGeo = trackGeo(new PIXI3D.PlaneGeometry({ width: isl.w + 1.8, height: isl.d + 1.8 }));
    const islFoam = new PIXI3D.Mesh3D({
      geometry: islFoamGeo,
      material: foamRingMat,
      position: { x: isl.x, y: -4.16, z: isl.z },
      rotation: { x: -Math.PI / 2, y: 0, z: 0 },
      castShadow: false,
      receiveShadow: false,
    });
    environmentRoot.addChild(islandPlinth, cap, islFoam);

    // Ruin column & boulder cluster crowning each outer sunken-basin terrace island
    environmentRoot.addChild(
      assets.createStaticProp(isl.columnKind, {
        position: { x: isl.x - (isl.x > 0 ? 1.0 : -1.0), y: isl.topY, z: isl.z - 0.8 },
        rotationY: i * 0.9,
        scale: 1.25,
        castShadow: true,
        receiveShadow: true,
      }),
    );
    environmentRoot.addChild(
      assets.createStaticProp('rock_cluster', {
        position: { x: isl.x + (isl.x > 0 ? 1.3 : -1.3), y: isl.topY - 0.1, z: isl.z + 1.5 },
        rotationY: i * 1.4,
        scale: 1.4,
        castShadow: true,
        receiveShadow: true,
      }),
    );
    if (isl.hasCypress) {
      environmentRoot.addChild(
        assets.createStaticProp(i % 3 === 0 ? 'tree_canopy' : 'tree_cypress', {
          position: { x: isl.x + (isl.x > 0 ? 1.6 : -1.6), y: isl.topY, z: isl.z - 1.8 },
          rotationY: i * 1.1,
          scale: 1.3,
          castShadow: true,
          receiveShadow: true,
        }),
      );
    }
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
    targetOffset: { x: 0, y: 1.1, z: 0 },
    distance: 14.6,
    minDistance: 10.5,
    maxDistance: 19.5,
    yaw: 0,
    pitch: 0.42,
    minPitch: 0.34,
    maxPitch: 1.15,
    positionDamping: 8.5,
    lookDamping: 11.5,
    traumaDecay: 2.2,
    shakeMaxOffset: 0.42,
    shakeScale: accessibility.getState().effectiveShakeScale,
    initialTarget: { x: spawn.x, y: spawn.y + 1.85, z: spawn.z - 2.6 },
  });
  cameraRig.cutTo({ x: spawn.x, y: spawn.y + 1.85, z: spawn.z - 2.6 });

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
        // Panoramic sunlit framing showing full Hero, elevated Citadel causeways, azure basin & warm sky
        const gentleYaw = reducedMotion ? 0 : Math.sin(elapsedSec * 0.22) * 0.12;
        cameraRig.setAngles(gentleYaw, 0.42);
        cameraRig.setDistance(14.6);
        cameraRig.setTarget({ x: hx, y: hy + 1.85, z: hz - 2.6 });
      } else {
        // Heroic ~41° chase camera showing rich 3D character/ruin silhouettes + crisp ground telegraphs
        cameraRig.setAngles(0, snapshot.boss.active ? 0.74 : 0.72);
        cameraRig.setDistance(snapshot.boss.active ? 16.4 : 15.0);
        const lookLeadZ = snapshot.boss.active ? -1.8 : -1.1;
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
      if (basinWaterTexture !== PIXI.Texture.WHITE) {
        basinWaterTexture.destroy(true);
      }
    },
  };
}
