import { Clock, Descriptor } from 'brought';
import {
  PIXI3D,
  RenderSync,
  applyTransform3D,
  blendTransform3D,
  type NodeRegistry,
} from 'brought/render';
import {
  ARENA_RADIUS,
  Game,
  PILLAR_HEIGHT,
  PILLAR_RADIUS,
  PLAYER_HEIGHT,
  Renderable,
  T3D,
  Time,
  VisualState,
  type PrismAimSnapshot,
  type RenderableKind,
} from '../sim/index.ts';

export interface PrismSceneKit {
  readonly geometries: {
    readonly playerCore: PIXI3D.IcosahedronGeometry;
    readonly playerProw: PIXI3D.ConeGeometry;
    readonly playerHalo: PIXI3D.TorusGeometry;
    readonly orbiterCore: PIXI3D.SphereGeometry;
    readonly orbiterRing: PIXI3D.TorusGeometry;
    readonly strikerHull: PIXI3D.ConeGeometry;
    readonly strikerCore: PIXI3D.IcosahedronGeometry;
    readonly projectile: PIXI3D.CapsuleGeometry;
    readonly shard: PIXI3D.IcosahedronGeometry;
    readonly pillarShaft: PIXI3D.CylinderGeometry;
    readonly pillarCrown: PIXI3D.TorusGeometry;
    readonly pulseRing: PIXI3D.TorusGeometry;
    readonly arenaDeck: PIXI3D.CylinderGeometry;
    readonly arenaOuterRing: PIXI3D.TorusGeometry;
    readonly arenaInnerRing: PIXI3D.TorusGeometry;
    readonly beaconPost: PIXI3D.CylinderGeometry;
    readonly aimRing: PIXI3D.TorusGeometry;
    readonly aimCenterDot: PIXI3D.SphereGeometry;
    readonly aimTick: PIXI3D.CubeGeometry;
    readonly aimGroundRing: PIXI3D.TorusGeometry;
  };
  readonly materials: {
    readonly playerCore: PIXI3D.Material3D;
    readonly playerReady: PIXI3D.Material3D;
    readonly playerFlash: PIXI3D.Material3D;
    readonly playerHalo: PIXI3D.Material3D;
    readonly orbiterCore: PIXI3D.Material3D;
    readonly orbiterRing: PIXI3D.Material3D;
    readonly strikerHull: PIXI3D.Material3D;
    readonly enemyFlash: PIXI3D.Material3D;
    readonly projectile: PIXI3D.Material3D;
    readonly shard: PIXI3D.Material3D;
    readonly pillarShaft: PIXI3D.Material3D;
    readonly pillarCrown: PIXI3D.Material3D;
    readonly pulseRing: PIXI3D.Material3D;
    readonly arenaDeck: PIXI3D.Material3D;
    readonly arenaOuterRing: PIXI3D.Material3D;
    readonly arenaInnerRing: PIXI3D.Material3D;
    readonly beaconPost: PIXI3D.Material3D;
    readonly aimReticle: PIXI3D.Material3D;
    readonly aimGroundRing: PIXI3D.Material3D;
  };
  dispose(): void;
}

export function createPrismSceneKit(): PrismSceneKit {
  const geometries = {
    playerCore: new PIXI3D.IcosahedronGeometry({ radius: 0.52, detail: 0 }),
    playerProw: new PIXI3D.ConeGeometry({ radius: 0.24, height: 0.56, radialSegments: 4 }),
    playerHalo: new PIXI3D.TorusGeometry({
      radius: 0.74,
      tube: 0.055,
      radialSegments: 8,
      tubularSegments: 28,
    }),
    orbiterCore: new PIXI3D.SphereGeometry({
      radius: 0.42,
      widthSegments: 16,
      heightSegments: 12,
    }),
    orbiterRing: new PIXI3D.TorusGeometry({
      radius: 0.62,
      tube: 0.055,
      radialSegments: 8,
      tubularSegments: 24,
    }),
    strikerHull: new PIXI3D.ConeGeometry({ radius: 0.42, height: 1.05, radialSegments: 4 }),
    strikerCore: new PIXI3D.IcosahedronGeometry({ radius: 0.22, detail: 0 }),
    projectile: new PIXI3D.CapsuleGeometry({
      radius: 0.12,
      height: 0.54,
      radialSegments: 8,
      heightSegments: 4,
    }),
    shard: new PIXI3D.IcosahedronGeometry({ radius: 0.34, detail: 0 }),
    pillarShaft: new PIXI3D.CylinderGeometry({
      radiusTop: PILLAR_RADIUS * 0.9,
      radiusBottom: PILLAR_RADIUS * 1.04,
      height: PILLAR_HEIGHT,
      radialSegments: 6,
    }),
    pillarCrown: new PIXI3D.TorusGeometry({
      radius: PILLAR_RADIUS * 0.9,
      tube: 0.065,
      radialSegments: 8,
      tubularSegments: 6,
    }),
    pulseRing: new PIXI3D.TorusGeometry({
      radius: 1.0,
      tube: 0.09,
      radialSegments: 8,
      tubularSegments: 48,
    }),
    arenaDeck: new PIXI3D.CylinderGeometry({
      radiusTop: ARENA_RADIUS + 0.55,
      radiusBottom: ARENA_RADIUS + 1.05,
      height: 0.75,
      radialSegments: 48,
    }),
    arenaOuterRing: new PIXI3D.TorusGeometry({
      radius: ARENA_RADIUS + 0.08,
      tube: 0.13,
      radialSegments: 10,
      tubularSegments: 72,
    }),
    arenaInnerRing: new PIXI3D.TorusGeometry({
      radius: ARENA_RADIUS * 0.54,
      tube: 0.045,
      radialSegments: 8,
      tubularSegments: 64,
    }),
    beaconPost: new PIXI3D.CylinderGeometry({
      radiusTop: 0.14,
      radiusBottom: 0.24,
      height: 1.35,
      radialSegments: 6,
    }),
    aimRing: new PIXI3D.TorusGeometry({
      radius: 0.42,
      tube: 0.03,
      radialSegments: 8,
      tubularSegments: 32,
    }),
    aimCenterDot: new PIXI3D.SphereGeometry({
      radius: 0.07,
      widthSegments: 10,
      heightSegments: 8,
    }),
    aimTick: new PIXI3D.CubeGeometry({
      width: 0.04,
      height: 0.032,
      depth: 0.22,
    }),
    aimGroundRing: new PIXI3D.TorusGeometry({
      radius: 0.34,
      tube: 0.018,
      radialSegments: 6,
      tubularSegments: 24,
    }),
  };

  const materials = {
    playerCore: new PIXI3D.Material3D({
      baseColor: 0x38bdf8,
      metallic: 0.35,
      roughness: 0.22,
      flatShading: true,
      emissive: { color: 0x0ea5e9, strength: 0.75 },
    }),
    playerReady: new PIXI3D.Material3D({
      baseColor: 0x7dd3fc,
      metallic: 0.4,
      roughness: 0.18,
      flatShading: true,
      emissive: { color: 0x38bdf8, strength: 1.35 },
    }),
    playerFlash: new PIXI3D.Material3D({
      baseColor: 0xffffff,
      metallic: 0.1,
      roughness: 0.2,
      flatShading: true,
      emissive: { color: 0xf43f5e, strength: 2.4 },
    }),
    playerHalo: new PIXI3D.Material3D({
      baseColor: 0xe0f2fe,
      metallic: 0.65,
      roughness: 0.2,
      emissive: { color: 0x38bdf8, strength: 0.9 },
    }),
    orbiterCore: new PIXI3D.Material3D({
      baseColor: 0xd946ef,
      metallic: 0.25,
      roughness: 0.34,
      emissive: { color: 0xa21caf, strength: 0.7 },
    }),
    orbiterRing: new PIXI3D.Material3D({
      baseColor: 0xf0abfc,
      metallic: 0.6,
      roughness: 0.25,
      emissive: { color: 0xc026d3, strength: 0.8 },
    }),
    strikerHull: new PIXI3D.Material3D({
      baseColor: 0xf97316,
      metallic: 0.35,
      roughness: 0.28,
      flatShading: true,
      emissive: { color: 0xea580c, strength: 0.9 },
    }),
    enemyFlash: new PIXI3D.Material3D({
      baseColor: 0xffffff,
      metallic: 0.1,
      roughness: 0.2,
      emissive: { color: 0xfef08a, strength: 2.6 },
    }),
    projectile: new PIXI3D.Material3D({
      baseColor: 0xbae6fd,
      metallic: 0.1,
      roughness: 0.15,
      emissive: { color: 0x38bdf8, strength: 2.4 },
    }),
    shard: new PIXI3D.Material3D({
      baseColor: 0xfacc15,
      metallic: 0.5,
      roughness: 0.18,
      flatShading: true,
      emissive: { color: 0xf59e0b, strength: 1.5 },
    }),
    pillarShaft: new PIXI3D.Material3D({
      baseColor: 0x24324f,
      metallic: 0.4,
      roughness: 0.45,
      flatShading: true,
    }),
    pillarCrown: new PIXI3D.Material3D({
      baseColor: 0x38bdf8,
      metallic: 0.5,
      roughness: 0.25,
      emissive: { color: 0x0284c7, strength: 1.1 },
    }),
    pulseRing: new PIXI3D.Material3D({
      baseColor: 0x7dd3fc,
      alphaMode: 'blend',
      alpha: 0.72,
      roughness: 0.1,
      emissive: { color: 0x38bdf8, strength: 2.2 },
    }),
    arenaDeck: new PIXI3D.Material3D({
      baseColor: 0x162138,
      metallic: 0.22,
      roughness: 0.74,
    }),
    arenaOuterRing: new PIXI3D.Material3D({
      baseColor: 0x38bdf8,
      metallic: 0.5,
      roughness: 0.25,
      emissive: { color: 0x0284c7, strength: 1.15 },
    }),
    arenaInnerRing: new PIXI3D.Material3D({
      baseColor: 0x1e3a5f,
      metallic: 0.4,
      roughness: 0.4,
      emissive: { color: 0x0369a1, strength: 0.6 },
    }),
    beaconPost: new PIXI3D.Material3D({
      baseColor: 0x334155,
      metallic: 0.55,
      roughness: 0.35,
      flatShading: true,
      emissive: { color: 0x0ea5e9, strength: 0.35 },
    }),
    aimReticle: new PIXI3D.Material3D({
      baseColor: 0xbae6fd,
      alphaMode: 'blend',
      alpha: 0.9,
      roughness: 0.14,
      emissive: { color: 0x38bdf8, strength: 1.9 },
    }),
    aimGroundRing: new PIXI3D.Material3D({
      baseColor: 0x38bdf8,
      alphaMode: 'blend',
      alpha: 0.32,
      roughness: 0.2,
      emissive: { color: 0x0ea5e9, strength: 0.95 },
    }),
  };

  return {
    geometries,
    materials,
    dispose(): void {
      for (const geom of Object.values(geometries)) {
        geom.destroy();
      }
      for (const mat of Object.values(materials)) {
        mat.destroy();
      }
    },
  };
}

/**
 * Mounts static lit arena architecture and lights inside `world3d`
 * (never touching `view3d.root` directly).
 */
export function mountArenaEnvironment(
  world3d: PIXI3D.Container3D,
  kit: PrismSceneKit,
): { readonly sun: PIXI3D.DirectionalLight } {
  const envGroup = new PIXI3D.Container3D({ label: 'arena-environment', parent: world3d });

  // Directional key light casting crisp shadows onto the non-shadow-casting floor.
  const sun = new PIXI3D.DirectionalLight({
    color: 0xfff4e0,
    intensity: 3.1,
    castShadow: true,
    position: { x: 9, y: 17, z: 8 },
    shadow: {
      bounds: PIXI3D.Box.fromCenterSize({ x: 0, y: 1, z: 0 }, 26),
      bias: 0.0015,
    },
  });
  sun.lookAt({ x: 0, y: 0, z: 0 });
  envGroup.addChild(sun);

  const fillAmbient = new PIXI3D.AmbientLight({
    color: 0x6280c8,
    intensity: 0.85,
  });
  envGroup.addChild(fillAmbient);

  const coreGlow = new PIXI3D.PointLight({
    color: 0x38bdf8,
    intensity: 14,
    range: 18,
    position: { x: 0, y: 4.5, z: 0 },
  });
  envGroup.addChild(coreGlow);

  // Arena deck: receiveShadow: true, castShadow: false (critical @pixi/3d shadow rule).
  const deck = new PIXI3D.Mesh3D({
    label: 'arena-deck',
    geometry: kit.geometries.arenaDeck,
    material: kit.materials.arenaDeck,
    position: { x: 0, y: -0.375, z: 0 },
    castShadow: false,
    receiveShadow: true,
  });
  envGroup.addChild(deck);

  const outerRing = new PIXI3D.Mesh3D({
    label: 'arena-outer-ring',
    geometry: kit.geometries.arenaOuterRing,
    material: kit.materials.arenaOuterRing,
    position: { x: 0, y: 0.08, z: 0 },
    castShadow: false,
    receiveShadow: false,
  });
  envGroup.addChild(outerRing);

  const innerRing = new PIXI3D.Mesh3D({
    label: 'arena-inner-ring',
    geometry: kit.geometries.arenaInnerRing,
    material: kit.materials.arenaInnerRing,
    position: { x: 0, y: 0.025, z: 0 },
    castShadow: false,
    receiveShadow: false,
  });
  envGroup.addChild(innerRing);

  // 8 perimeter boundary markers casting crisp radial shadows.
  const beaconCount = 8;
  for (let i = 0; i < beaconCount; i++) {
    const angle = (i / beaconCount) * Math.PI * 2;
    const radius = ARENA_RADIUS + 0.36;
    const beacon = new PIXI3D.Mesh3D({
      label: `arena-beacon-${i}`,
      geometry: kit.geometries.beaconPost,
      material: kit.materials.beaconPost,
      position: {
        x: Math.cos(angle) * radius,
        y: 0.62,
        z: Math.sin(angle) * radius,
      },
      castShadow: true,
      receiveShadow: true,
    });
    envGroup.addChild(beacon);
  }

  return { sun };
}

export interface PrismAimReticleHandle {
  update(aim: PrismAimSnapshot, elapsedSeconds: number, playing: boolean): void;
}

/**
 * Mounts a restrained, glowing 3D aim reticle inside `world3d`:
 * - Primary crosshair ring + center pip sit at projectile flight height (`PLAYER_HEIGHT`)
 *   so the reticle aligns directly under the mouse cursor with zero perspective parallax.
 * - A faint floor anchor ring at `y = 0.04` grounds the `(x, z)` aim point on the arena deck.
 */
export function mountAimReticle(
  world3d: PIXI3D.Container3D,
  kit: PrismSceneKit,
): PrismAimReticleHandle {
  const root = new PIXI3D.Container3D({
    label: 'aim-reticle',
    parent: world3d,
    visible: false,
    eventMode: 'none',
    interactiveChildren: false,
  });

  const ringGroup = new PIXI3D.Container3D({
    label: 'aim-reticle-ring-group',
    position: { x: 0, y: PLAYER_HEIGHT, z: 0 },
    parent: root,
  });

  const outerRing = new PIXI3D.Mesh3D({
    label: 'aim-ring',
    geometry: kit.geometries.aimRing,
    material: kit.materials.aimReticle,
    castShadow: false,
    receiveShadow: false,
  });

  const centerDot = new PIXI3D.Mesh3D({
    label: 'aim-center-dot',
    geometry: kit.geometries.aimCenterDot,
    material: kit.materials.aimReticle,
    castShadow: false,
    receiveShadow: false,
  });

  const tickOffset = 0.56;
  const tickNorth = new PIXI3D.Mesh3D({
    label: 'aim-tick-n',
    geometry: kit.geometries.aimTick,
    material: kit.materials.aimReticle,
    position: { x: 0, y: 0, z: -tickOffset },
    castShadow: false,
    receiveShadow: false,
  });
  const tickSouth = new PIXI3D.Mesh3D({
    label: 'aim-tick-s',
    geometry: kit.geometries.aimTick,
    material: kit.materials.aimReticle,
    position: { x: 0, y: 0, z: tickOffset },
    castShadow: false,
    receiveShadow: false,
  });
  const tickWest = new PIXI3D.Mesh3D({
    label: 'aim-tick-w',
    geometry: kit.geometries.aimTick,
    material: kit.materials.aimReticle,
    position: { x: -tickOffset, y: 0, z: 0 },
    rotation: { x: 0, y: Math.PI / 2, z: 0 },
    castShadow: false,
    receiveShadow: false,
  });
  const tickEast = new PIXI3D.Mesh3D({
    label: 'aim-tick-e',
    geometry: kit.geometries.aimTick,
    material: kit.materials.aimReticle,
    position: { x: tickOffset, y: 0, z: 0 },
    rotation: { x: 0, y: Math.PI / 2, z: 0 },
    castShadow: false,
    receiveShadow: false,
  });

  ringGroup.addChild(outerRing, centerDot, tickNorth, tickSouth, tickWest, tickEast);

  const groundRing = new PIXI3D.Mesh3D({
    label: 'aim-ground-ring',
    geometry: kit.geometries.aimGroundRing,
    material: kit.materials.aimGroundRing,
    position: { x: 0, y: 0.04, z: 0 },
    castShadow: false,
    receiveShadow: false,
    parent: root,
  });

  const arenaRadiusSq = ARENA_RADIUS * ARENA_RADIUS;

  return {
    update(aim: PrismAimSnapshot, elapsedSeconds: number, playing: boolean): void {
      if (!playing || !aim.active) {
        root.visible = false;
        return;
      }
      root.visible = true;
      root.position.set(aim.x, 0, aim.z);
      ringGroup.rotation.y = elapsedSeconds * 0.75;
      groundRing.visible = aim.x * aim.x + aim.z * aim.z <= arenaRadiusSq;
    },
  };
}

function buildEntityNode(kind: RenderableKind, kit: PrismSceneKit): PIXI3D.Container3D {
  const root = new PIXI3D.Container3D({ label: `entity-${kind}` });

  switch (kind) {
    case 'player': {
      const core = new PIXI3D.Mesh3D({
        label: 'primary',
        geometry: kit.geometries.playerCore,
        material: kit.materials.playerReady,
        castShadow: true,
        receiveShadow: true,
      });
      // Nose prow pointing along local +Z (facing direction).
      const prow = new PIXI3D.Mesh3D({
        label: 'prow',
        geometry: kit.geometries.playerProw,
        material: kit.materials.playerHalo,
        position: { x: 0, y: 0, z: 0.62 },
        rotation: { x: Math.PI / 2, y: 0, z: 0 },
        castShadow: true,
        receiveShadow: true,
      });
      const halo = new PIXI3D.Mesh3D({
        label: 'halo',
        geometry: kit.geometries.playerHalo,
        material: kit.materials.playerHalo,
        position: { x: 0, y: -0.05, z: 0 },
        castShadow: true,
        receiveShadow: false,
      });
      root.addChild(core, prow, halo);
      break;
    }
    case 'drone-orbiter': {
      const core = new PIXI3D.Mesh3D({
        label: 'primary',
        geometry: kit.geometries.orbiterCore,
        material: kit.materials.orbiterCore,
        castShadow: true,
        receiveShadow: true,
      });
      const ring = new PIXI3D.Mesh3D({
        label: 'ring',
        geometry: kit.geometries.orbiterRing,
        material: kit.materials.orbiterRing,
        rotation: { x: 0.55, y: 0, z: 0.35 },
        castShadow: true,
        receiveShadow: false,
      });
      root.addChild(core, ring);
      break;
    }
    case 'drone-striker': {
      const hull = new PIXI3D.Mesh3D({
        label: 'primary',
        geometry: kit.geometries.strikerHull,
        material: kit.materials.strikerHull,
        rotation: { x: Math.PI / 2, y: 0, z: 0 },
        castShadow: true,
        receiveShadow: true,
      });
      const tail = new PIXI3D.Mesh3D({
        label: 'tail',
        geometry: kit.geometries.strikerCore,
        material: kit.materials.orbiterRing,
        position: { x: 0, y: 0, z: -0.45 },
        castShadow: false,
        receiveShadow: false,
      });
      root.addChild(hull, tail);
      break;
    }
    case 'projectile': {
      const bolt = new PIXI3D.Mesh3D({
        label: 'primary',
        geometry: kit.geometries.projectile,
        material: kit.materials.projectile,
        rotation: { x: Math.PI / 2, y: 0, z: 0 },
        castShadow: false,
        receiveShadow: false,
      });
      root.addChild(bolt);
      break;
    }
    case 'shard': {
      const crystal = new PIXI3D.Mesh3D({
        label: 'primary',
        geometry: kit.geometries.shard,
        material: kit.materials.shard,
        castShadow: true,
        receiveShadow: false,
      });
      root.addChild(crystal);
      break;
    }
    case 'pillar': {
      const shaft = new PIXI3D.Mesh3D({
        label: 'primary',
        geometry: kit.geometries.pillarShaft,
        material: kit.materials.pillarShaft,
        castShadow: true,
        receiveShadow: true,
      });
      const crown = new PIXI3D.Mesh3D({
        label: 'crown',
        geometry: kit.geometries.pillarCrown,
        material: kit.materials.pillarCrown,
        position: { x: 0, y: PILLAR_HEIGHT * 0.5 - 0.14, z: 0 },
        castShadow: false,
        receiveShadow: false,
      });
      root.addChild(shaft, crown);
      break;
    }
    case 'pulse-ring': {
      const ring = new PIXI3D.Mesh3D({
        label: 'primary',
        geometry: kit.geometries.pulseRing,
        material: kit.materials.pulseRing,
        castShadow: false,
        receiveShadow: false,
      });
      root.addChild(ring);
      break;
    }
  }

  return root;
}

// ── RenderSync Services & Schedule ──────────────────────────────────────

export const Nodes3D = Descriptor.Service<
  NodeRegistry.HierarchicalNodeRegistry<PIXI3D.Container3D>
>()('Game/Nodes3D');

export const RenderClock = Descriptor.Service<{ readonly alpha: number }>()('Game/RenderClock');

export const SceneKitService = Descriptor.Service<PrismSceneKit>()('Game/SceneKit');

export const SyncScene3D = RenderSync.system(Game, {
  name: 'Game/SyncScene3D',
  renderable: Renderable,
  transform: T3D.Transform,
  registry: Nodes3D,
  select: {
    visual: Game.Query.read(VisualState),
  },
  redrawOn: [VisualState],
  resources: {
    time: Time,
  },
  services: {
    kit: SceneKitService,
  },
  create: ({ renderable, services }) => buildEntityNode(renderable.kind, services.kit),
  apply: (node, { renderable, transform, data, resources, services }) => {
    applyTransform3D(node, transform);

    const visual = data.visual.get();
    const time = resources.time.get();
    const isFlashing = visual.flashUntil !== null && !Clock.reached(time, visual.flashUntil);
    const primary = node.children[0];

    if (primary instanceof PIXI3D.Mesh3D) {
      if (renderable.kind === 'player') {
        primary.material = isFlashing
          ? services.kit.materials.playerFlash
          : visual.accent >= 0.999
            ? services.kit.materials.playerReady
            : services.kit.materials.playerCore;
      } else if (renderable.kind === 'drone-orbiter') {
        primary.material = isFlashing
          ? services.kit.materials.enemyFlash
          : services.kit.materials.orbiterCore;
      } else if (renderable.kind === 'drone-striker') {
        primary.material = isFlashing
          ? services.kit.materials.enemyFlash
          : services.kit.materials.strikerHull;
      }
    }
  },
});

export const InterpolateScene3D = RenderSync.interpolate(Game, {
  name: 'Game/InterpolateScene3D',
  registry: Nodes3D,
  previous: T3D.PreviousTransform,
  current: T3D.Transform,
  clock: RenderClock,
  blend: blendTransform3D,
  place: (node, transform) => {
    applyTransform3D(node, transform);
  },
});

export const renderSchedule = Game.Schedule(SyncScene3D, InterpolateScene3D);
