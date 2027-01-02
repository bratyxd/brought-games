import { Descriptor } from 'brought/core';
import {
  RenderSync,
  type NodeRegistry,
} from 'brought/render';
import {
  PIXI3D,
  Pixi3DNodeRegistry,
  applyTransform3D,
  blendTransform3D,
  dissolveModel3D,
  normalizeModel3D,
  type DissolveModel3DController,
} from 'brought/render3d';
import {
  Audio,
  GAME_TUNING,
  Renderable3D,
  SfxEvent,
  transform3D,
  type BoundGame,
  type EnemyArchetype,
  type Renderable3DKind,
  type ViewStateSnapshot,
} from '../sim/index.ts';
import {
  CHARACTER_TARGET_HEIGHTS,
  type CharacterAssetKey,
  type RiftbladeAssets,
  type RiggedCharacterInstance,
} from './assets.ts';

export const RenderClock = Descriptor.Service<{ readonly alpha: number }>()('Game/RenderClock');
export const Nodes3D = Descriptor.Service<
  NodeRegistry.HierarchicalNodeRegistry<PIXI3D.Container3D>
>()('Game/Nodes3D');

interface CharacterEntry {
  readonly kind: CharacterAssetKey;
  readonly entityId: number;
  readonly instance: RiggedCharacterInstance;
  hitFlashTimer: number;
  recoilTimer: number;
  lastState: string;
  lastComboStep: number;
  auraRing: PIXI3D.Mesh3D | null;
}

interface BladeEntry {
  readonly root: PIXI3D.Container3D;
  readonly model: PIXI3D.Model3D;
  readonly light: PIXI3D.PointLight;
  readonly anchorRing: PIXI3D.Mesh3D;
  spinAngle: number;
}

interface GateEntry {
  readonly root: PIXI3D.Container3D;
  readonly barrier: PIXI3D.Mesh3D;
  readonly barrierMat: PIXI3D.FlatMaterial;
  readonly gateZ: number;
  barrierAlpha: number;
}

interface ShrineEntry {
  readonly root: PIXI3D.Container3D;
  readonly beacon: PIXI3D.Mesh3D;
  readonly beaconMat: PIXI3D.FlatMaterial;
  readonly halo: PIXI3D.Mesh3D;
  readonly light: PIXI3D.PointLight;
  readonly x: number;
  readonly z: number;
}

interface AnimatedPropEntry {
  readonly kind: 'xp_shard' | 'projectile_enemy' | 'projectile_gale' | 'rift_echo';
  readonly root: PIXI3D.Container3D;
  readonly visual: PIXI3D.Container3D;
  readonly phase: number;
}

interface ActiveDissolve {
  readonly wrapper: PIXI3D.Container3D;
  readonly model: PIXI3D.Model3D;
  readonly controller: DissolveModel3DController;
  readonly ticker: { deltaMS: number; deltaTime: number };
}

export interface EntityRenderController {
  readonly registry: NodeRegistry.HierarchicalNodeRegistry<PIXI3D.Container3D>;
  createNode(entityId: number, kind: Renderable3DKind, variant: number): PIXI3D.Container3D;
  update(dtSeconds: number, snapshot: ViewStateSnapshot): void;
  triggerHitFlash(entityId: number, isShieldBlocked?: boolean): void;
  triggerHeroHitFlash(): void;
  spawnDissolve(entityId: number, archetype: EnemyArchetype, x: number, z: number): void;
  getHeroVisualPosition(): { readonly x: number; readonly y: number; readonly z: number } | null;
  getBladeVisualPosition(): { readonly x: number; readonly y: number; readonly z: number } | null;
  getEntityVisualPosition(entityId: number): { readonly x: number; readonly y: number; readonly z: number } | null;
  getActiveEntityCount(): number;
  dispose(): void;
}

function archetypeToAssetKey(archetype: EnemyArchetype): CharacterAssetKey {
  switch (archetype) {
    case 'stalker':
      return 'enemy_stalker';
    case 'caster':
      return 'enemy_caster';
    case 'sentinel':
      return 'enemy_sentinel';
    case 'boss':
      return 'boss_warden';
  }
}

export function createEntityRenderController(options: {
  readonly world3d: PIXI3D.Container3D;
  readonly assets: RiftbladeAssets;
}): EntityRenderController {
  const { world3d, assets } = options;

  const dissolveRoot = new PIXI3D.Container3D({ label: 'dissolve_ghosts' });
  world3d.addChild(dissolveRoot);

  // Shared geometries & materials for non-GLB auxiliary meshes (barriers, beacons, projectiles, rings)
  const ownedGeometries: PIXI3D.Geometry3D[] = [];
  const ownedMaterials: PIXI3D.BaseMaterial3D[] = [];
  const trackGeo = <T extends PIXI3D.Geometry3D>(g: T): T => {
    ownedGeometries.push(g);
    return g;
  };
  const trackMat = <T extends PIXI3D.BaseMaterial3D>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };

  const heroAuraGeo = trackGeo(
    new PIXI3D.TorusGeometry({ radius: 0.72, tube: 0.05, radialSegments: 8, tubularSegments: 28 }),
  );
  const heroAuraMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0x38f2ff,
      alphaMode: 'blend',
      alpha: 0.65,
      fog: false,
    }),
  );

  const bossAuraGeo = trackGeo(
    new PIXI3D.TorusGeometry({ radius: 1.45, tube: 0.08, radialSegments: 8, tubularSegments: 32 }),
  );
  const bossAuraMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0xff2d44,
      alphaMode: 'blend',
      alpha: 0.75,
      fog: false,
    }),
  );

  const bladeAnchorRingGeo = trackGeo(
    new PIXI3D.TorusGeometry({ radius: 1.1, tube: 0.06, radialSegments: 8, tubularSegments: 32 }),
  );
  const bladeAnchorRingMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0x22d3ee,
      alphaMode: 'blend',
      alpha: 0.78,
      fog: false,
    }),
  );

  const enemyBoltCoreGeo = trackGeo(new PIXI3D.IcosahedronGeometry({ radius: 0.24, detail: 1 }));
  const enemyBoltCoreMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0xff5a26,
      fog: false,
    }),
  );
  const enemyBoltHaloGeo = trackGeo(new PIXI3D.SphereGeometry({ radius: 0.42, widthSegments: 14, heightSegments: 10 }));
  const enemyBoltHaloMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0xffa63a,
      alphaMode: 'blend',
      alpha: 0.42,
      fog: false,
    }),
  );

  const galeWaveGeo = trackGeo(
    new PIXI3D.TorusGeometry({
      radius: 1.1,
      tube: 0.14,
      radialSegments: 8,
      tubularSegments: 22,
      arc: Math.PI * 0.75,
    }),
  );
  const galeWaveMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0x67f5ff,
      alphaMode: 'blend',
      alpha: 0.9,
      fog: false,
    }),
  );

  const gateBarrierGeo = trackGeo(new PIXI3D.PlaneGeometry({ width: 4.5, height: 4.1 }));
  const shrineBeaconGeo = trackGeo(
    new PIXI3D.CylinderGeometry({ radiusTop: 0.32, radiusBottom: 0.55, height: 6.5, radialSegments: 16, openEnded: true }),
  );
  const shrineHaloGeo = trackGeo(
    new PIXI3D.TorusGeometry({ radius: 1.55, tube: 0.06, radialSegments: 8, tubularSegments: 32 }),
  );
  const shrineHaloMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0x38f2ff,
      alphaMode: 'blend',
      alpha: 0.72,
      fog: false,
    }),
  );

  const riftEchoCoreGeo = trackGeo(new PIXI3D.IcosahedronGeometry({ radius: 0.46, detail: 0 }));
  const riftEchoCoreMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0x38f2ff,
      alphaMode: 'blend',
      alpha: 0.85,
      fog: false,
    }),
  );
  const riftEchoRingGeo = trackGeo(
    new PIXI3D.TorusGeometry({ radius: 1.65, tube: 0.08, radialSegments: 8, tubularSegments: 32 }),
  );
  const riftEchoRingMat = trackMat(
    new PIXI3D.FlatMaterial({
      baseColor: 0xa5f3fc,
      alphaMode: 'blend',
      alpha: 0.65,
      fog: false,
    }),
  );

  const nodeToCleanup = new Map<PIXI3D.Container3D, () => void>();
  const entityNodes = new Map<number, PIXI3D.Container3D>();
  const characters = new Map<number, CharacterEntry>();
  let heroEntry: CharacterEntry | null = null;
  let bladeEntry: BladeEntry | null = null;
  const gates = new Map<number, GateEntry>();
  const shrines = new Map<number, ShrineEntry>();
  const animatedProps = new Map<number, AnimatedPropEntry>();
  const activeDissolves: ActiveDissolve[] = [];

  const registry = Pixi3DNodeRegistry.make<PIXI3D.Container3D>(world3d, {
    onDetach: (node) => {
      const cleanup = nodeToCleanup.get(node);
      if (cleanup) {
        cleanup();
        nodeToCleanup.delete(node);
      }
      if (!node.destroyed) {
        node.destroy({ children: true });
      }
    },
  });

  const registerCharacter = (entityId: number, key: CharacterAssetKey): PIXI3D.Container3D => {
    const instance = assets.createRiggedCharacter(key, {
      cloneMaterials: true,
      label: `${key}_${entityId}`,
    });
    let auraRing: PIXI3D.Mesh3D | null = null;
    if (key === 'hero') {
      auraRing = new PIXI3D.Mesh3D({
        geometry: heroAuraGeo,
        material: heroAuraMat,
        position: { x: 0, y: 0.04, z: 0 },
        scale: { x: 1, y: 0.25, z: 1 },
        castShadow: false,
        receiveShadow: false,
        visible: false,
      });
      instance.root.addChild(auraRing);
    } else if (key === 'boss_warden') {
      auraRing = new PIXI3D.Mesh3D({
        geometry: bossAuraGeo,
        material: bossAuraMat,
        position: { x: 0, y: 0.05, z: 0 },
        scale: { x: 1, y: 0.25, z: 1 },
        castShadow: false,
        receiveShadow: false,
        visible: false,
      });
      instance.root.addChild(auraRing);
    }

    const entry: CharacterEntry = {
      kind: key,
      entityId,
      instance,
      hitFlashTimer: 0,
      recoilTimer: 0,
      lastState: 'Idle',
      lastComboStep: 0,
      auraRing,
    };

    characters.set(entityId, entry);
    entityNodes.set(entityId, instance.root);
    if (key === 'hero') {
      heroEntry = entry;
    }

    nodeToCleanup.set(instance.root, () => {
      characters.delete(entityId);
      entityNodes.delete(entityId);
      if (heroEntry === entry) {
        heroEntry = null;
      }
      instance.dispose();
    });

    return instance.root;
  };

  const createNode = (entityId: number, kind: Renderable3DKind, variant: number): PIXI3D.Container3D => {
    switch (kind) {
      case 'hero':
      case 'enemy_stalker':
      case 'enemy_caster':
      case 'enemy_sentinel':
      case 'boss_warden':
        return registerCharacter(entityId, kind);

      case 'riftblade': {
        const root = new PIXI3D.Container3D({ label: `riftblade_${entityId}` });
        const model = assets.createStaticProp('riftblade', {
          castShadow: true,
          receiveShadow: false,
          label: 'riftblade_mesh',
        });
        const light = new PIXI3D.PointLight({
          color: 0x22d3ee,
          intensity: 10,
          range: 7.5,
          position: { x: 0, y: 0.9, z: 0 },
        });
        const anchorRing = new PIXI3D.Mesh3D({
          geometry: bladeAnchorRingGeo,
          material: bladeAnchorRingMat,
          position: { x: 0, y: 0.04, z: 0 },
          scale: { x: 1, y: 0.2, z: 1 },
          castShadow: false,
          receiveShadow: false,
          visible: false,
        });
        root.addChild(model, light, anchorRing);
        root.visible = false;

        const entry: BladeEntry = {
          root,
          model,
          light,
          anchorRing,
          spinAngle: 0,
        };
        bladeEntry = entry;
        entityNodes.set(entityId, root);
        nodeToCleanup.set(root, () => {
          entityNodes.delete(entityId);
          if (bladeEntry === entry) {
            bladeEntry = null;
          }
        });
        return root;
      }

      case 'projectile_enemy': {
        const root = new PIXI3D.Container3D({ label: `proj_enemy_${entityId}` });
        const visual = new PIXI3D.Container3D();
        const core = new PIXI3D.Mesh3D({
          geometry: enemyBoltCoreGeo,
          material: enemyBoltCoreMat,
          castShadow: false,
          receiveShadow: false,
        });
        const halo = new PIXI3D.Mesh3D({
          geometry: enemyBoltHaloGeo,
          material: enemyBoltHaloMat,
          castShadow: false,
          receiveShadow: false,
        });
        visual.addChild(core, halo);
        visual.position.set(0, 0.95, 0);
        root.addChild(visual);

        const entry: AnimatedPropEntry = { kind, root, visual, phase: entityId * 0.7 };
        animatedProps.set(entityId, entry);
        entityNodes.set(entityId, root);
        nodeToCleanup.set(root, () => {
          animatedProps.delete(entityId);
          entityNodes.delete(entityId);
        });
        return root;
      }

      case 'projectile_gale': {
        const root = new PIXI3D.Container3D({ label: `proj_gale_${entityId}` });
        const visual = new PIXI3D.Container3D();
        const crescent = new PIXI3D.Mesh3D({
          geometry: galeWaveGeo,
          material: galeWaveMat,
          rotation: { x: 0, y: Math.PI * 0.125, z: 0 },
          scale: { x: 1.15, y: 0.45, z: 1.15 },
          castShadow: false,
          receiveShadow: false,
        });
        visual.addChild(crescent);
        visual.position.set(0, 1.0, 0);
        root.addChild(visual);

        const entry: AnimatedPropEntry = { kind, root, visual, phase: entityId * 0.5 };
        animatedProps.set(entityId, entry);
        entityNodes.set(entityId, root);
        nodeToCleanup.set(root, () => {
          animatedProps.delete(entityId);
          entityNodes.delete(entityId);
        });
        return root;
      }

      case 'xp_shard': {
        const root = new PIXI3D.Container3D({ label: `xp_shard_${entityId}` });
        const model = assets.createStaticProp('crystal_pickup', {
          scale: 0.62,
          castShadow: false,
          receiveShadow: false,
        });
        root.addChild(model);

        const entry: AnimatedPropEntry = { kind, root, visual: model, phase: entityId * 1.13 };
        animatedProps.set(entityId, entry);
        entityNodes.set(entityId, root);
        nodeToCleanup.set(root, () => {
          animatedProps.delete(entityId);
          entityNodes.delete(entityId);
        });
        return root;
      }

      case 'shrine': {
        const root = new PIXI3D.Container3D({ label: `shrine_${entityId}` });
        const model = assets.createStaticProp('rune_shrine', {
          castShadow: true,
          receiveShadow: true,
        });
        const beaconMat = new PIXI3D.FlatMaterial({
          baseColor: 0x38f2ff,
          alphaMode: 'blend',
          alpha: 0.24,
          doubleSided: true,
          fog: false,
        });
        const beacon = new PIXI3D.Mesh3D({
          geometry: shrineBeaconGeo,
          material: beaconMat,
          position: { x: 0, y: 3.3, z: 0 },
          castShadow: false,
          receiveShadow: false,
          visible: false,
        });
        const halo = new PIXI3D.Mesh3D({
          geometry: shrineHaloGeo,
          material: shrineHaloMat,
          position: { x: 0, y: 0.06, z: 0 },
          scale: { x: 1, y: 0.2, z: 1 },
          castShadow: false,
          receiveShadow: false,
          visible: false,
        });
        const light = new PIXI3D.PointLight({
          color: 0x38f2ff,
          intensity: 0,
          range: 8.5,
          position: { x: 0, y: 2.3, z: 0 },
        });
        root.addChild(model, beacon, halo, light);

        const entry: ShrineEntry = {
          root,
          beacon,
          beaconMat,
          halo,
          light,
          x: 0,
          z: 0,
        };
        shrines.set(entityId, entry);
        entityNodes.set(entityId, root);
        nodeToCleanup.set(root, () => {
          shrines.delete(entityId);
          entityNodes.delete(entityId);
          beaconMat.destroy();
        });
        return root;
      }

      case 'pillar': {
        const root = new PIXI3D.Container3D({ label: `pillar_${entityId}` });
        const propKey = variant % 2 === 1 ? 'pillar_broken' : 'pillar_ruin';
        const model = assets.createStaticProp(propKey, {
          castShadow: true,
          receiveShadow: true,
        });
        root.addChild(model);
        entityNodes.set(entityId, root);
        nodeToCleanup.set(root, () => {
          entityNodes.delete(entityId);
        });
        return root;
      }

      case 'gate': {
        const root = new PIXI3D.Container3D({ label: `gate_${entityId}` });
        const model = assets.createStaticProp('arch_gate', {
          scale: { x: 1.28, y: 1.04, z: 1.0 },
          castShadow: true,
          receiveShadow: true,
        });
        const barrierMat = new PIXI3D.FlatMaterial({
          baseColor: 0x22d3ee,
          alphaMode: 'blend',
          alpha: 0.44,
          doubleSided: true,
          fog: false,
        });
        const barrier = new PIXI3D.Mesh3D({
          geometry: gateBarrierGeo,
          material: barrierMat,
          position: { x: 0, y: 2.1, z: 0 },
          castShadow: false,
          receiveShadow: false,
        });
        root.addChild(model, barrier);

        const entry: GateEntry = {
          root,
          barrier,
          barrierMat,
          gateZ: 0,
          barrierAlpha: 0.44,
        };
        gates.set(entityId, entry);
        entityNodes.set(entityId, root);
        nodeToCleanup.set(root, () => {
          gates.delete(entityId);
          entityNodes.delete(entityId);
          barrierMat.destroy();
        });
        return root;
      }

      case 'rift_echo': {
        const root = new PIXI3D.Container3D({ label: `rift_echo_${entityId}` });
        const visual = new PIXI3D.Container3D();
        const core = new PIXI3D.Mesh3D({
          geometry: riftEchoCoreGeo,
          material: riftEchoCoreMat,
          position: { x: 0, y: 0.85, z: 0 },
          castShadow: false,
          receiveShadow: false,
        });
        const ring = new PIXI3D.Mesh3D({
          geometry: riftEchoRingGeo,
          material: riftEchoRingMat,
          position: { x: 0, y: 0.08, z: 0 },
          scale: { x: 1, y: 0.2, z: 1 },
          castShadow: false,
          receiveShadow: false,
        });
        visual.addChild(core, ring);
        root.addChild(visual);

        const entry: AnimatedPropEntry = { kind, root, visual, phase: entityId * 0.9 };
        animatedProps.set(entityId, entry);
        entityNodes.set(entityId, root);
        nodeToCleanup.set(root, () => {
          animatedProps.delete(entityId);
          entityNodes.delete(entityId);
        });
        return root;
      }
    }
  };

  let elapsedSec = 0;

  return {
    registry,
    createNode,
    update(dtSeconds, snapshot): void {
      elapsedSec += dtSeconds;

      // ── 1. Hero Animation & Emissive State ──────────────────────────────
      if (heroEntry) {
        const h = snapshot.hero;
        const action = h.action;
        const inst = heroEntry.instance;

        if (heroEntry.hitFlashTimer > 0) {
          heroEntry.hitFlashTimer = Math.max(0, heroEntry.hitFlashTimer - dtSeconds);
        }

        if (action === 'Dead') {
          inst.playClip('Death', { loop: false, speed: 1.0, fadeSeconds: 0.1 });
        } else if (action === 'Hitstun') {
          inst.playClip('Hit', {
            loop: false,
            speed: 1.25,
            fadeSeconds: 0.06,
            restart: heroEntry.lastState !== 'Hitstun',
          });
        } else if (action === 'Attacking') {
          const isNewAttack =
            heroEntry.lastState !== 'Attacking' || heroEntry.lastComboStep !== h.comboStep;
          if (h.comboStep >= 4) {
            inst.playClip('Special', {
              loop: false,
              speed: 1.45,
              fadeSeconds: 0.06,
              restart: isNewAttack,
            });
          } else {
            inst.playClip('Attack', {
              loop: false,
              speed: 1.65,
              fadeSeconds: 0.06,
              restart: isNewAttack,
            });
          }
        } else if (action === 'Charging') {
          inst.playClip('Special', {
            loop: false,
            speed: 0.28,
            fadeSeconds: 0.12,
            restart: heroEntry.lastState !== 'Charging',
          });
        } else if (action === 'Dashing' || action === 'WarpStriking') {
          inst.playClip('Run', { loop: true, speed: 2.1, fadeSeconds: 0.05 });
        } else if (h.speed > 0.45) {
          const moveSpeed = GAME_TUNING.hero.moveSpeed;
          const runSpeed = Math.max(0.75, Math.min(1.5, h.speed / moveSpeed));
          inst.playClip('Run', { loop: true, speed: runSpeed, fadeSeconds: 0.12 });
        } else {
          inst.playClip('Idle', { loop: true, speed: 1.0, fadeSeconds: 0.16 });
        }

        heroEntry.lastState = action;
        heroEntry.lastComboStep = h.comboStep;

        // Hero emissive accents (hit-flash > charging > chrono-crit > dash/warp)
        if (heroEntry.hitFlashTimer > 0) {
          inst.setEmissive(0xff4455, 2.4 * (heroEntry.hitFlashTimer / GAME_TUNING.juice.hitFlashDurationSec));
        } else if (action === 'Charging') {
          inst.setEmissive(0xfbbf24, 0.35 + h.chargeRatio * 1.4);
        } else if (action === 'WarpStriking' || action === 'Dashing') {
          inst.setEmissive(0x38f2ff, 1.1);
        } else if (h.chronoCritReady) {
          inst.setEmissive(0x38bdf8, 0.72);
        } else {
          inst.setEmissive(0xffffff, 0);
        }

        // Ground charge/chrono-crit aura ring under Hero
        if (heroEntry.auraRing) {
          const showAura = action === 'Charging' || h.chronoCritReady || snapshot.chrono.active;
          heroEntry.auraRing.visible = showAura;
          if (showAura) {
            const s = action === 'Charging' ? 0.8 + h.chargeRatio * 0.55 : 1.05;
            heroEntry.auraRing.scale.set(s, 0.25, s);
          }
        }
      }

      // ── 2. Enemies & Boss Animations, Hit-Flash, Tether, Stagger & Phase 2
      const enemyMap = new Map(snapshot.enemies.map((e) => [e.id, e]));
      const chronoTimeScale = snapshot.chrono.active ? 0.35 : 1.0;

      for (const [id, entry] of characters) {
        if (entry === heroEntry) continue;
        const snap = enemyMap.get(id);
        const inst = entry.instance;

        if (entry.hitFlashTimer > 0) {
          entry.hitFlashTimer = Math.max(0, entry.hitFlashTimer - dtSeconds);
        }
        if (entry.recoilTimer > 0) {
          entry.recoilTimer = Math.max(0, entry.recoilTimer - dtSeconds);
          const recoilT = entry.recoilTimer / 0.14;
          const bump = 1 + 0.07 * recoilT;
          inst.model.scale.set(inst.baseScale * bump, inst.baseScale * (1 - 0.04 * recoilT), inst.baseScale * bump);
        } else {
          inst.model.scale.set(inst.baseScale, inst.baseScale, inst.baseScale);
        }

        if (!snap) continue;

        const st = snap.state;
        const isCaster = snap.archetype === 'caster';
        const isSentinel = snap.archetype === 'sentinel';
        const isBoss = snap.archetype === 'boss';

        if (st === 'Dead') {
          inst.playClip('Death', { loop: false, speed: 1.0, fadeSeconds: 0.08 });
        } else if (st === 'Staggered') {
          inst.playClip('Hit', { loop: true, speed: 0.45 * chronoTimeScale, fadeSeconds: 0.08 });
        } else if (st === 'Windup') {
          const clip = isCaster ? 'Special' : 'Attack';
          inst.playClip(clip, {
            loop: false,
            speed: 0.55 * chronoTimeScale,
            fadeSeconds: 0.08,
            restart: entry.lastState !== 'Windup',
          });
        } else if (st === 'Active') {
          const clip = isCaster ? 'Special' : 'Attack';
          inst.playClip(clip, {
            loop: false,
            speed: 1.65 * chronoTimeScale,
            fadeSeconds: 0.05,
            restart: entry.lastState !== 'Active' && entry.lastState !== 'Windup',
          });
        } else if (st === 'Chase') {
          const moveClip = isCaster || isSentinel ? 'Walk' : 'Run';
          inst.playClip(moveClip, { loop: true, speed: 1.05 * chronoTimeScale, fadeSeconds: 0.14 });
        } else {
          inst.playClip('Idle', { loop: true, speed: 1.0 * chronoTimeScale, fadeSeconds: 0.18 });
        }
        entry.lastState = st;

        // Emissive accent priority on cloned per-instance materials
        if (entry.hitFlashTimer > 0) {
          const flash = entry.hitFlashTimer / GAME_TUNING.juice.hitFlashDurationSec;
          inst.setEmissive(0xffffff, 2.8 * flash);
        } else if (snap.staggered) {
          const pulse = 1.15 + 0.45 * Math.sin(elapsedSec * 9.0);
          inst.setEmissive(0xfacc15, pulse);
        } else if (snap.tethered) {
          inst.setEmissive(0x22d3ee, 0.92);
        } else if (isBoss && snapshot.boss.phase === 2) {
          inst.setEmissive(0xff2d44, 0.72 + 0.18 * Math.sin(elapsedSec * 5.2));
        } else if (snapshot.chrono.active) {
          inst.setEmissive(0x60a5fa, 0.55);
        } else if (st === 'Windup') {
          inst.setEmissive(0xf97316, 0.48);
        } else {
          inst.setEmissive(0xffffff, 0);
        }

        if (isBoss && entry.auraRing) {
          const phase2 = snapshot.boss.active && snapshot.boss.phase === 2;
          entry.auraRing.visible = phase2;
          if (phase2) {
            const s = 1.0 + 0.08 * Math.sin(elapsedSec * 5.5);
            entry.auraRing.scale.set(s, 0.25, s);
          }
        }
      }

      // ── 3. Signature Spectral Riftblade Pose & Glow ─────────────────────
      if (bladeEntry) {
        const b = snapshot.blade;
        if (b.state === 'Stowed') {
          bladeEntry.root.visible = false;
          bladeEntry.light.intensity = 0;
        } else if (b.state === 'Flying' || b.state === 'Recalling') {
          bladeEntry.root.visible = true;
          bladeEntry.spinAngle += dtSeconds * (b.state === 'Recalling' ? 24 : 18);
          bladeEntry.model.position.set(0, 0.95, 0);
          bladeEntry.model.rotation.set(Math.PI / 2, bladeEntry.spinAngle, 0);
          bladeEntry.anchorRing.visible = false;
          bladeEntry.light.intensity = b.state === 'Recalling' ? 13 : 10;
        } else {
          // Planted Rift Anchor: stabbed ~165 deg into stone floor, pommel high with cyan glow!
          bladeEntry.root.visible = true;
          bladeEntry.model.position.set(0, 1.52, 0);
          bladeEntry.model.rotation.set((165 * Math.PI) / 180, 0.35, 0);
          bladeEntry.anchorRing.visible = true;
          const ringScale = 0.85 + 0.12 * Math.sin(elapsedSec * 6.0);
          bladeEntry.anchorRing.scale.set(ringScale, 0.2, ringScale);
          bladeEntry.light.intensity = 9.5 + 2.5 * Math.sin(elapsedSec * 7.0);
        }
      }

      // ── 4. Zone Gates (Glowing Cyan Barrier While Closed) ───────────────
      for (const gate of gates.values()) {
        const gz = gate.root.position.z;
        // Zone 0 gate sits at z ~ -14 (opens once cloister or sanctum unlocked)
        // Zone 1 gate sits at z ~ -48 (opens once sanctum unlocked)
        const isZone0Gate = Math.abs(gz - GAME_TUNING.arena.gates[0]!.z) < 4;
        const isOpen = isZone0Gate
          ? snapshot.highestZoneUnlocked !== 'causeway'
          : snapshot.highestZoneUnlocked === 'sanctum';

        const targetAlpha = isOpen ? 0 : 0.36 + 0.08 * Math.sin(elapsedSec * 4.2);
        gate.barrierAlpha += (targetAlpha - gate.barrierAlpha) * Math.min(1, dtSeconds * 6.5);
        gate.barrier.visible = gate.barrierAlpha > 0.015;
        gate.barrierMat.alpha = Math.max(0, gate.barrierAlpha);
      }

      // ── 5. Rune Shrines (Beacon & Halo Glow When Unlocked) ──────────────
      for (const shrine of shrines.values()) {
        const sx = shrine.root.position.x;
        const sz = shrine.root.position.z;
        let matched = snapshot.shrines[0];
        let bestDistSq = Infinity;
        for (const s of snapshot.shrines) {
          const dx = s.x - sx;
          const dz = s.z - sz;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            matched = s;
          }
        }
        if (!matched) continue;

        const ready = matched.unlocked && !matched.used;
        shrine.beacon.visible = ready;
        shrine.halo.visible = ready;
        if (ready) {
          const pulse = 0.2 + 0.08 * Math.sin(elapsedSec * 3.8);
          shrine.beaconMat.alpha = pulse;
          shrine.halo.rotation.y = elapsedSec * 1.1;
          shrine.light.intensity = matched.playerInRange ? 14 : 10;
        } else if (matched.used) {
          shrine.light.intensity = 2.2;
        } else {
          shrine.light.intensity = 0;
        }
      }

      // ── 6. Animated Pickups, Projectiles & Rift Echoes ──────────────────
      for (const prop of animatedProps.values()) {
        if (prop.kind === 'xp_shard') {
          prop.visual.position.set(0, 0.24 + Math.sin(elapsedSec * 4.2 + prop.phase) * 0.12, 0);
          prop.visual.rotation.set(0, elapsedSec * 2.6 + prop.phase, 0);
        } else if (prop.kind === 'projectile_enemy') {
          prop.visual.rotation.set(elapsedSec * 5.0, elapsedSec * 7.2 + prop.phase, 0);
        } else if (prop.kind === 'rift_echo') {
          const pulse = 0.92 + 0.16 * Math.sin(elapsedSec * 14.0 + prop.phase);
          prop.visual.scale.set(pulse, pulse, pulse);
          prop.visual.rotation.set(0, elapsedSec * 4.5, 0);
        }
      }

      // ── 7. Active Enemy/Boss Death Dissolves (`dissolveModel3D`) ────────
      const dtMs = dtSeconds * 1000;
      for (let i = activeDissolves.length - 1; i >= 0; i--) {
        const d = activeDissolves[i]!;
        if (d.model.player && !d.model.destroyed) {
          d.ticker.deltaMS = dtMs;
          d.ticker.deltaTime = dtSeconds * 60;
          d.model.player.update(d.ticker as unknown as Parameters<typeof d.model.player.update>[0]);
        }
        const finished = d.controller.update(dtSeconds);
        if (finished) {
          d.wrapper.removeFromParent();
          if (!d.wrapper.destroyed) {
            d.wrapper.destroy({ children: true });
          }
          activeDissolves.splice(i, 1);
        }
      }
    },
    triggerHitFlash(entityId, isShieldBlocked): void {
      const entry = characters.get(entityId);
      if (!entry) return;
      entry.hitFlashTimer = GAME_TUNING.juice.hitFlashDurationSec;
      if (!isShieldBlocked) {
        entry.recoilTimer = 0.14;
      }
    },
    triggerHeroHitFlash(): void {
      if (heroEntry) {
        heroEntry.hitFlashTimer = GAME_TUNING.juice.hitFlashDurationSec * 1.4;
      }
    },
    spawnDissolve(entityId, archetype, x, z): void {
      const key = archetypeToAssetKey(archetype);
      const source = assets.getSource(key);
      const existing = entityNodes.get(entityId);

      const wrapper = new PIXI3D.Container3D({ label: `dissolve_${key}_${entityId}` });
      if (existing && !existing.destroyed) {
        wrapper.position.set(existing.position.x, existing.position.y, existing.position.z);
        wrapper.quaternion = new PIXI3D.Quaternion(
          existing.quaternion.x,
          existing.quaternion.y,
          existing.quaternion.z,
          existing.quaternion.w,
        );
        existing.visible = false;
      } else {
        wrapper.position.set(x, 0, z);
      }

      const model = new PIXI3D.Model3D({
        source,
        autoUpdate: false,
        castShadow: false,
        receiveShadow: false,
      });
      normalizeModel3D(model, {
        targetHeight: CHARACTER_TARGET_HEIGHTS[key],
        anchorY: 'bottom',
        centerXZ: true,
      });
      wrapper.addChild(model);
      dissolveRoot.addChild(wrapper);

      if (model.player) {
        const deathState = model.player.getState('Death');
        if (deathState) {
          deathState.loop = false;
          deathState.gotoAndPlay(0);
        }
      }

      const isBoss = archetype === 'boss';
      const controller = dissolveModel3D(model, {
        durationSeconds: isBoss ? 1.3 : 0.65,
        edgeColor: isBoss ? [8.0, 4.8, 1.0] : [1.8, 6.2, 8.0],
        disableOutline: true,
        destroyOnComplete: true,
      });

      activeDissolves.push({
        wrapper,
        model,
        controller,
        ticker: { deltaMS: 16.67, deltaTime: 1 },
      });
    },
    getHeroVisualPosition(): { readonly x: number; readonly y: number; readonly z: number } | null {
      if (!heroEntry || heroEntry.instance.root.destroyed) return null;
      const p = heroEntry.instance.root.position;
      return { x: p.x, y: p.y, z: p.z };
    },
    getBladeVisualPosition(): { readonly x: number; readonly y: number; readonly z: number } | null {
      if (!bladeEntry || bladeEntry.root.destroyed) return null;
      const p = bladeEntry.root.position;
      return { x: p.x, y: p.y, z: p.z };
    },
    getEntityVisualPosition(entityId): { readonly x: number; readonly y: number; readonly z: number } | null {
      const node = entityNodes.get(entityId);
      if (!node || node.destroyed) return null;
      return { x: node.position.x, y: node.position.y, z: node.position.z };
    },
    getActiveEntityCount(): number {
      return entityNodes.size;
    },
    dispose(): void {
      for (const d of activeDissolves) {
        d.controller.dispose();
        d.wrapper.removeFromParent();
        if (!d.wrapper.destroyed) {
          d.wrapper.destroy({ children: true });
        }
      }
      activeDissolves.length = 0;
      registry.clear();
      dissolveRoot.removeFromParent();
      if (!dissolveRoot.destroyed) {
        dissolveRoot.destroy({ children: true });
      }
      for (const geo of ownedGeometries) {
        geo.destroy();
      }
      for (const mat of ownedMaterials) {
        mat.destroy();
      }
    },
  };
}

/**
 * Create the Ritmo render schedule (`Sync3D`, `Interpolate3D`, `PlayAudioEvents`).
 * `controller` is optional so `src/lint.ts` can introspect the schedule headlessly in Node.
 */
export function createRenderSchedule(
  Game: BoundGame,
  controller?: EntityRenderController | null,
) {
  const Sync3D = RenderSync.system(Game, {
    name: 'Game/Sync3D',
    renderable: Renderable3D,
    registry: Nodes3D,
    create: ({ entity, renderable }) => {
      if (controller) {
        return controller.createNode(entity as number, renderable.kind, renderable.variant);
      }
      // Headless lint fallback (never reached in live WebGPU/WebGL view)
      return new PIXI3D.Container3D({ label: `lint_${renderable.kind}` });
    },
    apply: () => {},
  });

  const Interpolate3D = RenderSync.interpolate(Game, {
    name: 'Game/Interpolate3D',
    registry: Nodes3D,
    previous: transform3D.PreviousTransform,
    current: transform3D.Transform,
    clock: RenderClock,
    blend: blendTransform3D,
    place: (node, transform) => {
      applyTransform3D(node, transform);
    },
  });

  const PlayAudioEvents = Game.System(
    'Game/PlayAudioEvents',
    {
      events: {
        sfx: Game.System.readEvent(SfxEvent),
      },
      services: {
        audio: Game.System.service(Audio),
      },
    },
    ({ events, services }) => {
      for (const evt of events.sfx.all()) {
        const isUi = evt.cue === 'ui_click' || evt.cue === 'ui_hover';
        services.audio.play(evt.cue, {
          channel: isUi ? 'ui' : 'sfx',
          volume: evt.intensity ?? 1,
        });
      }
    },
  );

  return Game.Schedule(Sync3D, Interpolate3D, PlayAudioEvents);
}
