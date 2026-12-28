import { Clock, Descriptor, transform2DLerp } from 'brought/core';
import { PIXI, PixiNodeRegistry, RenderSync, type BroughtRendererHandle, type NodeRegistry } from 'brought/render';
import {
  CrewCarry,
  CrewIdentity,
  CrewLocalPos,
  CrewRenderable,
  CrewVisual,
  CrisisData,
  CrisisRenderable,
  CrisisVisual,
  DEFAULT_TUNING,
  Game,
  ProjectileRenderable,
  RaiderRenderable,
  RaiderVisual,
  Time,
  TrackRenderable,
  TrackVisual,
  Transform2D,
  type CrewRole,
  type StationId,
  type ViewStateSnapshot,
} from '../sim/index.ts';
import type { AtlasFrameName } from './atlas-manifest.ts';
import { createAshlineJuiceLayer, type AshlineJuiceLayer } from './juice.ts';
import { createTrainVisualRig, type TrainVisualRig } from './train-renderer.ts';

// ── Render-only Services (5 Dedicated PixiNodeRegistries + RenderClock + Atlas) ──

const TrackEntitiesRegistrySvc = Descriptor.Service<
  NodeRegistry.NodeRegistry<PIXI.Container>
>()('Ashline/TrackEntitiesRegistry');

const RaiderRegistrySvc = Descriptor.Service<
  NodeRegistry.NodeRegistry<PIXI.Container>
>()('Ashline/RaiderRegistry');

const CrisisRegistrySvc = Descriptor.Service<
  NodeRegistry.NodeRegistry<PIXI.Container>
>()('Ashline/CrisisRegistry');

const CrewRegistrySvc = Descriptor.Service<
  NodeRegistry.NodeRegistry<PIXI.Container>
>()('Ashline/CrewRegistry');

const ProjectileRegistrySvc = Descriptor.Service<
  NodeRegistry.NodeRegistry<PIXI.Container>
>()('Ashline/ProjectileRegistry');

const RenderClockSvc = Descriptor.Service<{ readonly alpha: number }>()('Ashline/RenderClock');
const AtlasSvc = Descriptor.Service<PIXI.Spritesheet>()('Ashline/Atlas');

interface WorldClickCallbacks {
  readonly onCrisisClick: (entityId: number, isRightClick: boolean) => void;
  readonly onCrewClick: (entityId: number, downed: boolean, isRightClick: boolean) => void;
}
const WorldCallbacksSvc = Descriptor.Service<WorldClickCallbacks>()('Ashline/WorldCallbacks');

const ROLE_BADGES: Readonly<Record<CrewRole, { readonly glyph: string; readonly color: number }>> = {
  conductor: { glyph: '*', color: 0xf5e6b8 },
  stoker: { glyph: '1', color: 0xff6b2b },
  gunner: { glyph: '2', color: 0x38bdf8 },
  fixer: { glyph: '3', color: 0x2dd4bf },
};

const ROLE_FRAME_PREFIX: Readonly<Record<CrewRole, string>> = {
  conductor: 'crew_conductor',
  stoker: 'crew_stoker',
  gunner: 'crew_gunner',
  fixer: 'crew_fixer',
};

function makeHpBarNode(width: number, yOffset: number): {
  readonly root: PIXI.Container;
  readonly fill: PIXI.Graphics;
} {
  const root = new PIXI.Container();
  root.position.set(0, yOffset);
  const bg = new PIXI.Graphics()
    .rect(-width * 0.5, -2.5, width, 5)
    .fill(0x111318)
    .stroke({ width: 1, color: 0x334155 });
  const fill = new PIXI.Graphics().rect(-width * 0.5 + 1, -1.5, width - 2, 3).fill(0x22c55e);
  root.addChild(bg, fill);
  return { root, fill };
}

function updateBarFill(bar: PIXI.Graphics, width: number, ratio: number, color: number): void {
  const clamped = Math.max(0, Math.min(1, ratio));
  bar.clear();
  if (clamped > 0.01) {
    bar.rect(-width * 0.5 + 1, -1.5, (width - 2) * clamped, 3).fill(color);
  }
}

// ── 5 RenderSync Systems + 4 RenderSync Interpolate Systems ─────────────

const RenderTrackEntities = RenderSync.system(Game, {
  name: 'Ashline/RenderTrackEntities',
  renderable: TrackRenderable,
  transform: Transform2D.Transform,
  registry: TrackEntitiesRegistrySvc,
  redrawOn: [TrackVisual],
  select: {
    visual: Game.Query.read(TrackVisual),
  },
  resources: { time: Time },
  services: { atlas: AtlasSvc },
  create: ({ renderable, services }) => {
    const node = new PIXI.Container();
    const frameMap: Readonly<Record<typeof renderable.kind, AtlasFrameName>> = {
      rockfall: 'hazard_rockfall',
      broken_rail: 'hazard_broken_rail',
      salvage_crate: 'loot_crate',
      derelict_wreck: 'loot_wreck',
    };
    const spr = new PIXI.Sprite(services.atlas.textures[frameMap[renderable.kind]]!);
    spr.anchor.set(0.5, 0.5);
    spr.label = 'body';
    node.addChild(spr);

    const hpBar = makeHpBarNode(36, -34);
    hpBar.root.label = 'hpBar';
    hpBar.root.visible = false;
    hpBar.fill.label = 'hpFill';
    node.addChild(hpBar.root);
    return node;
  },
  apply: (node, { renderable, transform, data, resources }) => {
    node.position.set(transform.x, transform.y);
    const vis = data.visual.get();
    const time = resources.time.get();
    const body = node.getChildByLabel('body') as PIXI.Sprite | null;
    if (body) {
      const flashing = vis.flashUntil !== null && !Clock.reached(time, vis.flashUntil);
      body.tint = flashing ? 0xffffff : vis.harpooned ? 0xbae6fd : 0xffffff;
      body.alpha = flashing ? 0.65 : 1;
    }
    const hpRoot = node.getChildByLabel('hpBar') as PIXI.Container | null;
    if (hpRoot) {
      const showHp = renderable.kind === 'rockfall' && vis.hpRatio < 0.99;
      hpRoot.visible = showHp;
      if (showHp) {
        const fill = hpRoot.getChildByLabel('hpFill') as PIXI.Graphics | null;
        if (fill) updateBarFill(fill, 36, vis.hpRatio, 0xf59e0b);
      }
    }
  },
});

const InterpolateTrackEntities = RenderSync.interpolate(Game, {
  name: 'Ashline/InterpolateTrackEntities',
  registry: TrackEntitiesRegistrySvc,
  previous: Transform2D.PreviousTransform,
  current: Transform2D.Transform,
  clock: RenderClockSvc,
  blend: transform2DLerp,
  place: (node, pos) => {
    node.position.set(pos.x, pos.y);
  },
});

const RenderRaiders = RenderSync.system(Game, {
  name: 'Ashline/RenderRaiders',
  renderable: RaiderRenderable,
  transform: Transform2D.Transform,
  registry: RaiderRegistrySvc,
  redrawOn: [RaiderVisual],
  select: {
    visual: Game.Query.read(RaiderVisual),
  },
  resources: { time: Time },
  services: { atlas: AtlasSvc },
  create: ({ renderable, services }) => {
    const node = new PIXI.Container();
    const frame: AtlasFrameName =
      renderable.kind === 'skiff' ? 'raider_skiff' : 'raider_gun_truck';
    const spr = new PIXI.Sprite(services.atlas.textures[frame]!);
    spr.anchor.set(0.5, 0.5);
    spr.label = 'body';
    node.addChild(spr);

    const hpBar = makeHpBarNode(42, -28);
    hpBar.root.label = 'hpBar';
    hpBar.fill.label = 'hpFill';
    node.addChild(hpBar.root);
    return node;
  },
  apply: (node, { transform, data, resources }) => {
    node.position.set(transform.x, transform.y);
    const vis = data.visual.get();
    const time = resources.time.get();
    const body = node.getChildByLabel('body') as PIXI.Sprite | null;
    if (body) {
      const flashing = vis.flashUntil !== null && !Clock.reached(time, vis.flashUntil);
      body.tint = flashing ? 0xfef08a : 0xffffff;
    }
    const hpRoot = node.getChildByLabel('hpBar') as PIXI.Container | null;
    if (hpRoot) {
      hpRoot.visible = vis.hpRatio < 0.99;
      const fill = hpRoot.getChildByLabel('hpFill') as PIXI.Graphics | null;
      if (fill) updateBarFill(fill, 42, vis.hpRatio, 0xef4444);
    }
  },
});

const InterpolateRaiders = RenderSync.interpolate(Game, {
  name: 'Ashline/InterpolateRaiders',
  registry: RaiderRegistrySvc,
  previous: Transform2D.PreviousTransform,
  current: Transform2D.Transform,
  clock: RenderClockSvc,
  blend: transform2DLerp,
  place: (node, pos) => {
    node.position.set(pos.x, pos.y);
  },
});

const RenderCrises = RenderSync.system(Game, {
  name: 'Ashline/RenderCrises',
  renderable: CrisisRenderable,
  transform: Transform2D.Transform,
  registry: CrisisRegistrySvc,
  redrawOn: [CrisisVisual, CrisisData],
  select: {
    visual: Game.Query.read(CrisisVisual),
  },
  resources: { time: Time },
  services: { atlas: AtlasSvc, callbacks: WorldCallbacksSvc },
  create: ({ entity, renderable, services }) => {
    const node = new PIXI.Container();
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new PIXI.Circle(0, 0, 22);
    node.on('pointertap', (e: PIXI.FederatedPointerEvent) => {
      if (e.button === 0) services.callbacks.onCrisisClick(entity, false);
    });
    node.on('rightclick', () => services.callbacks.onCrisisClick(entity, true));

    const frame: AtlasFrameName = renderable.kind === 'fire' ? 'fx_fire_0' : 'fx_breach';
    const spr = new PIXI.Sprite(services.atlas.textures[frame]!);
    spr.anchor.set(0.5, 0.5);
    spr.label = 'body';
    node.addChild(spr);

    const progBar = makeHpBarNode(28, -20);
    progBar.root.label = 'progBar';
    progBar.root.visible = false;
    progBar.fill.label = 'progFill';
    node.addChild(progBar.root);
    return node;
  },
  apply: (node, { renderable, transform, data, resources, services }) => {
    node.position.set(transform.x, transform.y);
    const vis = data.visual.get();
    const time = resources.time.get();
    const body = node.getChildByLabel('body') as PIXI.Sprite | null;
    if (body && renderable.kind === 'fire') {
      const fIdx = Math.floor(time.step / 6) % 3;
      const frame: AtlasFrameName =
        fIdx === 0 ? 'fx_fire_0' : fIdx === 1 ? 'fx_fire_1' : 'fx_fire_2';
      body.texture = services.atlas.textures[frame]!;
      body.scale.set(0.75 + 0.3 * vis.intensity);
    }
    const progRoot = node.getChildByLabel('progBar') as PIXI.Container | null;
    if (progRoot) {
      progRoot.visible = vis.progress > 0.02;
      if (progRoot.visible) {
        const fill = progRoot.getChildByLabel('progFill') as PIXI.Graphics | null;
        if (fill) {
          updateBarFill(
            fill,
            28,
            vis.progress,
            renderable.kind === 'fire' ? 0x38bdf8 : 0x2dd4bf,
          );
        }
      }
    }
  },
});

const RenderCrew = RenderSync.system(Game, {
  name: 'Ashline/RenderCrew',
  renderable: CrewRenderable,
  transform: Transform2D.Transform,
  registry: CrewRegistrySvc,
  redrawOn: [CrewVisual, CrewLocalPos, CrewCarry],
  select: {
    identity: Game.Query.read(CrewIdentity),
    localPos: Game.Query.read(CrewLocalPos),
    visual: Game.Query.read(CrewVisual),
  },
  resources: { time: Time },
  services: { atlas: AtlasSvc, callbacks: WorldCallbacksSvc },
  create: ({ entity, renderable, services }) => {
    const node = new PIXI.Container();
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new PIXI.Circle(0, 0, 18);

    const badgeInfo = ROLE_BADGES[renderable.role];
    const orderRing = new PIXI.Graphics()
      .circle(0, 0, 15)
      .stroke({ width: 2, color: badgeInfo.color, alpha: 0.9 });
    orderRing.label = 'orderRing';
    orderRing.visible = false;
    node.addChild(orderRing);

    const startFrame = `${ROLE_FRAME_PREFIX[renderable.role]}_walk_0` as AtlasFrameName;
    const spr = new PIXI.Sprite(services.atlas.textures[startFrame]!);
    spr.anchor.set(0.5, 0.5);
    spr.label = 'body';
    node.addChild(spr);

    const itemSpr = new PIXI.Sprite(services.atlas.textures['item_coal']!);
    itemSpr.anchor.set(0.5, 0.5);
    itemSpr.scale.set(0.76);
    itemSpr.position.set(10, 6);
    itemSpr.label = 'item';
    itemSpr.visible = false;
    node.addChild(itemSpr);

    const badge = new PIXI.BitmapText({
      text: badgeInfo.glyph,
      style: {
        fontFamily: 'monospace',
        fontSize: 10,
        fill: badgeInfo.color,
      },
    });
    badge.anchor.set(0.5, 0.5);
    badge.position.set(0, -17);
    badge.label = 'badge';
    node.addChild(badge);

    const hpBar = makeHpBarNode(24, 15);
    hpBar.root.label = 'hpBar';
    hpBar.root.visible = false;
    hpBar.fill.label = 'hpFill';
    node.addChild(hpBar.root);

    node.on('pointertap', (e: PIXI.FederatedPointerEvent) => {
      if (e.button !== 0) return;
      const downed = (node as PIXI.Container & { __ashlineDowned?: boolean }).__ashlineDowned === true;
      services.callbacks.onCrewClick(entity, downed, false);
    });
    node.on('rightclick', () => {
      const downed = (node as PIXI.Container & { __ashlineDowned?: boolean }).__ashlineDowned === true;
      services.callbacks.onCrewClick(entity, downed, true);
    });

    return node;
  },
  apply: (node, { renderable, transform, data, resources, services }) => {
    node.position.set(transform.x, transform.y);
    const vis = data.visual.get();
    const localPos = data.localPos.get();
    const time = resources.time.get();
    (node as PIXI.Container & { __ashlineDowned?: boolean }).__ashlineDowned =
      vis.stateTag === 'Downed';

    const body = node.getChildByLabel('body') as PIXI.Sprite | null;
    if (body) {
      const prefix = ROLE_FRAME_PREFIX[renderable.role];
      let suffix = 'walk_0';
      if (vis.stateTag === 'Downed') {
        suffix = 'downed';
      } else if (vis.stateTag === 'Working' || vis.stateTag === 'Operating') {
        suffix = 'work';
      } else if (vis.stateTag === 'Moving') {
        suffix = Math.sin(vis.walkPhase) >= 0 ? 'walk_0' : 'walk_1';
      }
      const frame = `${prefix}_${suffix}` as AtlasFrameName;
      body.texture = services.atlas.textures[frame]!;
      body.scale.set(localPos.facingX < -0.1 ? -1 : 1, 1);
      const flashing = vis.flashUntil !== null && !Clock.reached(time, vis.flashUntil);
      body.tint = flashing ? 0xfca5a5 : 0xffffff;
    }

    const itemSpr = node.getChildByLabel('item') as PIXI.Sprite | null;
    if (itemSpr) {
      if (vis.carried === 'none') {
        itemSpr.visible = false;
      } else {
        const itemFrame: AtlasFrameName =
          vis.carried === 'coal'
            ? 'item_coal'
            : vis.carried === 'extinguisher'
              ? 'item_extinguisher'
              : 'item_wrench';
        itemSpr.texture = services.atlas.textures[itemFrame]!;
        itemSpr.position.set(localPos.facingX < -0.1 ? -10 : 10, 5);
        itemSpr.visible = true;
      }
    }

    const orderRing = node.getChildByLabel('orderRing') as PIXI.Graphics | null;
    if (orderRing) {
      orderRing.visible = vis.hasOrder;
    }

    const hpRoot = node.getChildByLabel('hpBar') as PIXI.Container | null;
    if (hpRoot) {
      const show = vis.stateTag === 'Downed' || vis.hpRatio < 0.99;
      hpRoot.visible = show;
      if (show) {
        const fill = hpRoot.getChildByLabel('hpFill') as PIXI.Graphics | null;
        if (fill) {
          if (vis.stateTag === 'Downed') {
            updateBarFill(fill, 24, vis.reviveProgress, 0x2dd4bf);
          } else {
            updateBarFill(fill, 24, vis.hpRatio, vis.hpRatio > 0.4 ? 0x22c55e : 0xf43f5e);
          }
        }
      }
    }
  },
});

const InterpolateCrew = RenderSync.interpolate(Game, {
  name: 'Ashline/InterpolateCrew',
  registry: CrewRegistrySvc,
  previous: Transform2D.PreviousTransform,
  current: Transform2D.Transform,
  clock: RenderClockSvc,
  blend: transform2DLerp,
  place: (node, pos) => {
    node.position.set(pos.x, pos.y);
  },
});

const RenderProjectiles = RenderSync.system(Game, {
  name: 'Ashline/RenderProjectiles',
  renderable: ProjectileRenderable,
  transform: Transform2D.Transform,
  registry: ProjectileRegistrySvc,
  services: { atlas: AtlasSvc },
  create: ({ renderable, services }) => {
    const node = new PIXI.Container();
    const frameMap: Readonly<Record<typeof renderable.kind, AtlasFrameName>> = {
      cannon_shell: 'proj_cannon',
      raider_bolt: 'proj_raider_bolt',
      raider_shell: 'proj_raider_shell',
    };
    const spr = new PIXI.Sprite(services.atlas.textures[frameMap[renderable.kind]]!);
    spr.anchor.set(0.5, 0.5);
    node.addChild(spr);
    return node;
  },
  apply: (node, { transform }) => {
    node.position.set(transform.x, transform.y);
    node.rotation = transform.rotation;
  },
});

const InterpolateProjectiles = RenderSync.interpolate(Game, {
  name: 'Ashline/InterpolateProjectiles',
  registry: ProjectileRegistrySvc,
  previous: Transform2D.PreviousTransform,
  current: Transform2D.Transform,
  clock: RenderClockSvc,
  blend: transform2DLerp,
  place: (node, pos) => {
    node.position.set(pos.x, pos.y);
    node.rotation = pos.rotation;
  },
});

export const RenderWorldSchedule = Game.Schedule(
  RenderTrackEntities,
  InterpolateTrackEntities,
  RenderRaiders,
  InterpolateRaiders,
  RenderCrises,
  RenderCrew,
  InterpolateCrew,
  RenderProjectiles,
  InterpolateProjectiles,
);

// ── World Renderer Assembly ─────────────────────────────────────────────

interface ParallaxProp {
  readonly sprite: PIXI.Sprite;
  readonly baseX: number;
  readonly y: number;
  readonly speedMult: number;
  readonly wrapWidth: number;
}

export interface WorldRendererCallbacks {
  readonly onStationClick: (station: StationId, isRightClick: boolean) => void;
  readonly onCrisisClick: (entityId: number, isRightClick: boolean) => void;
  readonly onCrewClick: (entityId: number, downed: boolean, isRightClick: boolean) => void;
}

export interface AshlineWorldRenderer {
  readonly renderSchedule: typeof RenderWorldSchedule;
  readonly worldCameraContainer: PIXI.Container;
  readonly juice: AshlineJuiceLayer;
  readonly trainRig: TrainVisualRig;
  readonly serviceEntries: readonly [
    ReturnType<typeof Game.Runtime.service<typeof TrackEntitiesRegistrySvc>>,
    ReturnType<typeof Game.Runtime.service<typeof RaiderRegistrySvc>>,
    ReturnType<typeof Game.Runtime.service<typeof CrisisRegistrySvc>>,
    ReturnType<typeof Game.Runtime.service<typeof CrewRegistrySvc>>,
    ReturnType<typeof Game.Runtime.service<typeof ProjectileRegistrySvc>>,
    ReturnType<typeof Game.Runtime.service<typeof RenderClockSvc>>,
    ReturnType<typeof Game.Runtime.service<typeof AtlasSvc>>,
    ReturnType<typeof Game.Runtime.service<typeof WorldCallbacksSvc>>,
  ];
  setAlpha(alpha: number): void;
  layout(viewportWidth: number, viewportHeight: number): void;
  screenToWorld(clientX: number, clientY: number): { readonly x: number; readonly y: number };
  sync(view: ViewStateSnapshot, alpha: number, dtSec: number): void;
  dispose(): void;
}

export function createAshlineWorldRenderer(
  renderer: BroughtRendererHandle,
  sheet: PIXI.Spritesheet,
  callbacks: WorldRendererCallbacks,
): AshlineWorldRenderer {
  const tex = (name: AtlasFrameName): PIXI.Texture => sheet.textures[name]!;

  // ── 1. Ash Wastes Background & Parallax (renderer.background2d) ───────
  const bgContainer = new PIXI.Container();
  bgContainer.eventMode = 'none';
  renderer.background2d.addChild(bgContainer);

  const skyBg = new PIXI.Graphics();
  bgContainer.addChild(skyBg);

  const farParallax = new PIXI.Container();
  const midParallax = new PIXI.Container();
  bgContainer.addChild(farParallax, midParallax);

  const parallaxProps: ParallaxProp[] = [];
  const farLayout: ReadonlyArray<{ readonly frame: AtlasFrameName; readonly x: number; readonly y: number; readonly scale: number }> = [
    { frame: 'prop_mesa_0', x: 110, y: 84, scale: 1.05 },
    { frame: 'prop_mesa_1', x: 380, y: 78, scale: 0.95 },
    { frame: 'prop_mesa_0', x: 720, y: 86, scale: 1.1 },
    { frame: 'prop_mesa_1', x: 1040, y: 76, scale: 0.92 },
    { frame: 'prop_mesa_0', x: 1360, y: 84, scale: 1.0 },
  ];
  for (const item of farLayout) {
    const spr = new PIXI.Sprite(tex(item.frame));
    spr.anchor.set(0.5, 0.5);
    spr.scale.set(item.scale);
    spr.alpha = 0.62;
    farParallax.addChild(spr);
    parallaxProps.push({ sprite: spr, baseX: item.x, y: item.y, speedMult: 0.28, wrapWidth: 1680 });
  }

  const midLayout: ReadonlyArray<{ readonly frame: AtlasFrameName; readonly x: number; readonly yFrac: number; readonly scale: number }> = [
    { frame: 'prop_dune_0', x: 140, yFrac: 0.22, scale: 1.0 },
    { frame: 'prop_ruin_0', x: 470, yFrac: 0.2, scale: 0.95 },
    { frame: 'prop_dune_0', x: 840, yFrac: 0.23, scale: 1.08 },
    { frame: 'prop_ruin_0', x: 1210, yFrac: 0.19, scale: 0.92 },
    { frame: 'prop_dune_0', x: 240, yFrac: 0.85, scale: 1.12 },
    { frame: 'prop_ruin_0', x: 640, yFrac: 0.86, scale: 1.0 },
    { frame: 'prop_dune_0', x: 1020, yFrac: 0.84, scale: 1.05 },
    { frame: 'prop_ruin_0', x: 1380, yFrac: 0.86, scale: 0.96 },
  ];
  for (const item of midLayout) {
    const spr = new PIXI.Sprite(tex(item.frame));
    spr.anchor.set(0.5, 0.5);
    spr.scale.set(item.scale);
    spr.alpha = 0.72;
    midParallax.addChild(spr);
    parallaxProps.push({ sprite: spr, baseX: item.x, y: item.yFrac, speedMult: 0.58, wrapWidth: 1680 });
  }

  // ── 2. World Camera & Ordered Gameplay Layers (renderer.world2d) ──────
  const worldCameraContainer = new PIXI.Container();
  renderer.world2d.addChild(worldCameraContainer);

  const trackLayer = new PIXI.Container();
  trackLayer.eventMode = 'none';
  const trackEntitiesLayer = new PIXI.Container();
  const trainCrisisLayer = new PIXI.Container();
  const trainCrewLayer = new PIXI.Container();
  const raidersLayer = new PIXI.Container();
  const projectilesLayer = new PIXI.Container();

  const trainRig = createTrainVisualRig(sheet, callbacks.onStationClick);
  const juice = createAshlineJuiceLayer(sheet, {
    onCarFlash: (carIndex) => trainRig.flashCar(carIndex),
    onFurnaceFlare: () => trainRig.flareFurnace(),
    onCannonRecoil: () => trainRig.recoilCannon(),
  });

  // 3 horizontal rail lanes with seamless TilingSprite track_tile
  const trackTiles: PIXI.TilingSprite[] = [];
  const laneHighlight = new PIXI.Graphics();
  trackLayer.addChild(laneHighlight);

  const trackTileTex = tex('track_tile');
  for (let l = 0; l < 3; l++) {
    const laneY = DEFAULT_TUNING.world.laneYs[l]!;
    const tiling = new PIXI.TilingSprite({
      texture: trackTileTex,
      width: 1600,
      height: 56,
    });
    tiling.anchor.set(0.5, 0.5);
    tiling.position.set(0, laneY);
    trackLayer.addChild(tiling);
    trackTiles.push(tiling);
  }

  // Glowing amber lane-switch chevrons ahead of locomotive prow
  const switchChevrons: PIXI.Sprite[] = [];
  for (let k = 0; k < 3; k++) {
    const chev = new PIXI.Sprite(tex('switch_chevron'));
    chev.anchor.set(0.5, 0.5);
    chev.visible = false;
    trackLayer.addChild(chev);
    switchChevrons.push(chev);
  }

  worldCameraContainer.addChild(
    trackLayer,
    trackEntitiesLayer,
    trainRig.trainContainer,
    trainCrisisLayer,
    trainCrewLayer,
    trainRig.harpoonCableLayer,
    raidersLayer,
    projectilesLayer,
    juice.container,
  );

  // ── 3. Dedicated PixiNodeRegistry per RenderSync.system ───────────────
  const trackEntitiesRegistry = PixiNodeRegistry.make(trackEntitiesLayer);
  const raiderRegistry = PixiNodeRegistry.make(raidersLayer);
  const crisisRegistry = PixiNodeRegistry.make(trainCrisisLayer);
  const crewRegistry = PixiNodeRegistry.make(trainCrewLayer);
  const projectileRegistry = PixiNodeRegistry.make(projectilesLayer);

  const clockBox = { alpha: 0 };

  const serviceEntries = [
    Game.Runtime.service(TrackEntitiesRegistrySvc, trackEntitiesRegistry),
    Game.Runtime.service(RaiderRegistrySvc, raiderRegistry),
    Game.Runtime.service(CrisisRegistrySvc, crisisRegistry),
    Game.Runtime.service(CrewRegistrySvc, crewRegistry),
    Game.Runtime.service(ProjectileRegistrySvc, projectileRegistry),
    Game.Runtime.service(RenderClockSvc, clockBox),
    Game.Runtime.service(AtlasSvc, sheet),
    Game.Runtime.service(WorldCallbacksSvc, {
      onCrisisClick: callbacks.onCrisisClick,
      onCrewClick: callbacks.onCrewClick,
    }),
  ] as const;

  let curViewportW = 1280;
  let curViewportH = 720;
  let camBaseX = 640;
  let camBaseY = 360;
  let camScale = 1;

  const layout = (viewportWidth: number, viewportHeight: number): void => {
    curViewportW = Math.max(320, viewportWidth);
    curViewportH = Math.max(240, viewportHeight);

    // Draw warm Ash Wastes backdrop bands
    skyBg.clear();
    skyBg.rect(0, 0, curViewportW, curViewportH).fill(0x2a2422);
    skyBg.rect(0, 0, curViewportW, curViewportH * 0.24).fill(0x201b19);
    skyBg.rect(0, curViewportH * 0.78, curViewportW, curViewportH * 0.22).fill(0x221d1b);

    // Fit logical playfield (1100x440) inside the safe band between top/bottom HUD bars
    const topHud = 56;
    const bottomHud = 56;
    const safeH = Math.max(160, curViewportH - topHud - bottomHud);
    const scaleX = curViewportW / 1100;
    const scaleY = safeH / 440;
    camScale = Math.min(scaleX, scaleY);
    camBaseX = curViewportW * 0.5;
    camBaseY = topHud + safeH * 0.5;

    worldCameraContainer.scale.set(camScale);
    worldCameraContainer.position.set(camBaseX, camBaseY);

    // Widen track tiles so rails always span edge-to-edge on ultra-wide viewports
    const worldSpanW = Math.ceil(curViewportW / Math.max(0.25, camScale)) + 260;
    for (const tile of trackTiles) {
      tile.width = worldSpanW;
    }
  };

  layout(renderer.app.screen.width, renderer.app.screen.height);

  let idleScrollUnits = 0;

  return {
    renderSchedule: RenderWorldSchedule,
    worldCameraContainer,
    juice,
    trainRig,
    serviceEntries,

    setAlpha(alpha: number): void {
      clockBox.alpha = alpha;
    },

    layout,

    screenToWorld(clientX: number, clientY: number) {
      const rect = renderer.app.canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: (sx - worldCameraContainer.x) / Math.max(0.01, camScale),
        y: (sy - worldCameraContainer.y) / Math.max(0.01, camScale),
      };
    },

    sync(view: ViewStateSnapshot, alpha: number, dtSec: number): void {
      const isPlaying = view.flow === 'Running' || view.flow === 'Paused';
      worldCameraContainer.visible = isPlaying;

      // Compute interpolated scroll distance (gentle atmospheric drift on menus)
      let scrollUnits: number;
      if (isPlaying) {
        const interpMeters =
          view.train.prevDistanceMeters +
          (view.train.distanceMeters - view.train.prevDistanceMeters) * alpha;
        scrollUnits = interpMeters / DEFAULT_TUNING.world.metersPerWorldUnit;
      } else {
        idleScrollUnits += dtSec * 36;
        scrollUnits = idleScrollUnits;
      }

      // Update parallax terrain props
      for (const prop of parallaxProps) {
        const raw = (prop.baseX - scrollUnits * prop.speedMult) % prop.wrapWidth;
        const wrapped = raw < -140 ? raw + prop.wrapWidth : raw;
        const yPos = prop.y <= 1 ? curViewportH * prop.y : prop.y;
        prop.sprite.position.set(wrapped, yPos);
      }

      if (!isPlaying) {
        return;
      }

      const trainWorldY =
        view.train.prevTrainY + (view.train.trainY - view.train.prevTrainY) * alpha;

      // Scroll 3 horizontal track lanes seamlessly
      const tileOffset = -(scrollUnits % 128);
      for (const tile of trackTiles) {
        tile.tilePosition.x = tileOffset;
      }

      // Highlight target rail lane cleanly
      const targetLaneY = DEFAULT_TUNING.world.laneYs[view.train.lane];
      laneHighlight.clear();
      laneHighlight
        .rect(-780, targetLaneY - 30, 1560, 60)
        .fill({ color: 0xe6a835, alpha: 0.08 });

      // Show forward switch chevrons while sliding between lanes
      const switching = Math.abs(targetLaneY - trainWorldY) > 6;
      for (let k = 0; k < switchChevrons.length; k++) {
        const chev = switchChevrons[k]!;
        chev.visible = switching;
        if (switching) {
          chev.position.set(DEFAULT_TUNING.world.trainCenterX + 275 + k * 42, targetLaneY);
          chev.alpha = 0.85 - k * 0.18;
        }
      }

      trainRig.sync(view, trainWorldY, dtSec);
      const juiceOut = juice.step(dtSec, view, trainWorldY);
      worldCameraContainer.position.set(camBaseX + juiceOut.shakeX, camBaseY + juiceOut.shakeY);
    },

    dispose(): void {
      trackEntitiesRegistry.clear();
      raiderRegistry.clear();
      crisisRegistry.clear();
      crewRegistry.clear();
      projectileRegistry.clear();
      juice.dispose();
      trainRig.dispose();
      bgContainer.destroy({ children: true });
      worldCameraContainer.destroy({ children: true });
    },
  };
}
