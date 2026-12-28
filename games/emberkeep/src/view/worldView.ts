import {
  Clock,
  Descriptor,
  Scalar,
  transform2DLerp,
  type NodeRegistry,
} from 'brought/core';
import {
  Container,
  Graphics,
  PixiNodeRegistry,
  Rectangle,
  RenderSync,
  Sprite,
  type FederatedPointerEvent,
} from 'brought/render';
import type { ActorKind, ZoneId } from '../data/schemas.ts';
import {
  ActorRenderable,
  ActorVisual,
  DEFAULT_TUNING,
  EnemyData,
  Game,
  Health,
  PlayerCombatState,
  PlayerStats,
  ProjectileRenderable,
  Time,
  Transform2D,
  getZoneDef,
  type AimActionPayload,
  type EmberkeepViewState,
  type TelegraphView,
} from '../sim/index.ts';
import type { EmberkeepAtlas } from './assets.ts';

// Dedicated NodeRegistry services (NEVER shared across two RenderSync systems!)
export const ActorNodes = Descriptor.Service<NodeRegistry.HierarchicalNodeRegistry<Container>>()(
  'Emberkeep/ActorNodes',
);
export const ProjectileNodes = Descriptor.Service<
  NodeRegistry.HierarchicalNodeRegistry<Container>
>()('Emberkeep/ProjectileNodes');
export const RenderClock = Descriptor.Service<{ readonly alpha: number }>()(
  'Emberkeep/RenderClock',
);
export const AtlasService = Descriptor.Service<EmberkeepAtlas>()('Emberkeep/Atlas');

const WORLD_WIDTH = DEFAULT_TUNING.zoneCols * DEFAULT_TUNING.tileSize; // 480
const WORLD_HEIGHT = DEFAULT_TUNING.zoneRows * DEFAULT_TUNING.tileSize; // 320
const BLADE_TINTS = [0xc0cbdc, 0xffffff, 0xfeae34, 0xfee761] as const;

interface ActorNodeParts {
  readonly root: Container;
  readonly sprite: Sprite;
  readonly shieldSprite: Sprite | null;
  readonly parryRing: Sprite | null;
  readonly hpBarBg: Graphics | null;
  readonly hpBarFill: Graphics | null;
  readonly kind: ActorKind;
}

const actorPartsMap = new WeakMap<Container, ActorNodeParts>();

function createActorNode(kind: ActorKind, atlas: EmberkeepAtlas): Container {
  const root = new Container();

  const shadowRadiusX = kind === 'warden' ? 12 : kind === 'sentinel' ? 8 : 6;
  const shadowRadiusY = kind === 'warden' ? 5 : 3;
  const shadow = new Graphics()
    .ellipse(0, kind === 'warden' ? 6 : 4, shadowRadiusX, shadowRadiusY)
    .fill({ color: 0x181425, alpha: 0.45 });
  root.addChild(shadow);

  const initialFrame =
    kind === 'player'
      ? 'knight_down_0'
      : kind === 'warden'
        ? 'warden_p1_0'
        : `${kind}_0`;

  const sprite = new Sprite(atlas.frame(initialFrame));
  sprite.anchor.set(0.5, kind === 'warden' ? 0.62 : 0.65);
  root.addChild(sprite);

  let shieldSprite: Sprite | null = null;
  let parryRing: Sprite | null = null;
  let hpBarBg: Graphics | null = null;
  let hpBarFill: Graphics | null = null;

  if (kind === 'player') {
    shieldSprite = new Sprite(atlas.frame('knight_shield'));
    shieldSprite.anchor.set(0.5, 0.5);
    shieldSprite.visible = false;
    root.addChild(shieldSprite);

    parryRing = new Sprite(atlas.frame('fx_parry_ring'));
    parryRing.anchor.set(0.5, 0.5);
    parryRing.visible = false;
    root.addChild(parryRing);
  } else if (kind !== 'warden') {
    hpBarBg = new Graphics().rect(-8, -15, 16, 3).fill(0x181425);
    hpBarBg.visible = false;
    root.addChild(hpBarBg);

    hpBarFill = new Graphics().rect(-7, -14, 14, 1).fill(0xe43b44);
    hpBarFill.visible = false;
    root.addChild(hpBarFill);
  }

  actorPartsMap.set(root, {
    root,
    sprite,
    shieldSprite,
    parryRing,
    hpBarBg,
    hpBarFill,
    kind,
  });
  return root;
}

function applyActorVisuals(
  node: Container,
  kind: ActorKind,
  visual: {
    readonly facingX: number;
    readonly facingY: number;
    readonly moving: boolean;
    readonly flashUntil: Clock.Deadline<60> | null;
  },
  health: { readonly current: number; readonly max: number } | undefined,
  enemyData: { readonly phase: number } | undefined,
  playerCombat:
    | { readonly _tag: string; readonly parryUntil?: Clock.Deadline<60> | null; readonly dirX?: number; readonly dirY?: number }
    | undefined,
  time: Clock.Time<60>,
  atlas: EmberkeepAtlas,
): void {
  const parts = actorPartsMap.get(node);
  if (!parts) return;

  const animFrame = visual.moving
    ? Math.floor(time.step / 10) % 2
    : kind === 'warden'
      ? Math.floor(time.step / 24) % 2
      : 0;

  if (kind === 'player') {
    const absX = Math.abs(visual.facingX);
    const absY = Math.abs(visual.facingY);
    if (absX > absY) {
      parts.sprite.texture = atlas.frame(`knight_side_${animFrame}`);
      parts.sprite.scale.x = visual.facingX < 0 ? -1 : 1;
    } else if (visual.facingY < 0) {
      parts.sprite.texture = atlas.frame(`knight_up_${animFrame}`);
      parts.sprite.scale.x = 1;
    } else {
      parts.sprite.texture = atlas.frame(`knight_down_${animFrame}`);
      parts.sprite.scale.x = 1;
    }

    // Subtle dash squash/stretch & alpha
    if (playerCombat?._tag === 'dashing') {
      parts.sprite.scale.y = 0.92;
      parts.sprite.alpha = 0.78;
    } else {
      parts.sprite.scale.y = 1;
      parts.sprite.alpha = 1;
    }

    // Shield sprite & active parry ring
    if (parts.shieldSprite && parts.parryRing) {
      const guarding = playerCombat?._tag === 'guarding';
      parts.shieldSprite.visible = guarding;
      if (guarding) {
        const dx = playerCombat.dirX ?? visual.facingX;
        const dy = playerCombat.dirY ?? visual.facingY;
        parts.shieldSprite.position.set(dx * 7, dy * 7 - 2);
        const parryActive =
          playerCombat.parryUntil !== null &&
          playerCombat.parryUntil !== undefined &&
          !Clock.reached(time, playerCombat.parryUntil);
        parts.parryRing.visible = parryActive;
        parts.parryRing.alpha = parryActive ? 0.85 : 0;
        parts.parryRing.scale.set(0.85);
      } else {
        parts.parryRing.visible = false;
      }
    }
  } else if (kind === 'warden') {
    const phaseKey = (enemyData?.phase ?? 1) >= 2 ? 'warden_p2' : 'warden_p1';
    parts.sprite.texture = atlas.frame(`${phaseKey}_${animFrame}`);
    parts.sprite.scale.x = visual.facingX < -0.15 ? -1 : 1;
  } else {
    parts.sprite.texture = atlas.frame(`${kind}_${animFrame}`);
    parts.sprite.scale.x = visual.facingX < -0.15 ? -1 : 1;
  }

  // Hit flash tint
  const isFlashing = visual.flashUntil !== null && !Clock.reached(time, visual.flashUntil);
  if (isFlashing) {
    parts.sprite.tint = kind === 'player' ? 0xe43b44 : 0xffffff;
  } else {
    parts.sprite.tint = 0xffffff;
  }

  // Non-boss enemy compact HP bar (shown only once damaged)
  if (parts.hpBarBg && parts.hpBarFill && health) {
    const damaged = health.current > 0 && health.current < health.max;
    parts.hpBarBg.visible = damaged;
    parts.hpBarFill.visible = damaged;
    if (damaged) {
      const ratio = Math.max(0, Math.min(1, health.current / health.max));
      parts.hpBarFill.scale.x = ratio;
    }
  }
}

export const SyncActors = RenderSync.system(Game, {
  name: 'Emberkeep/SyncActors',
  renderable: ActorRenderable,
  transform: Transform2D.Transform2D,
  registry: ActorNodes,
  select: {
    visual: Game.Query.read(ActorVisual),
    health: Game.Query.optional(Health),
    enemyData: Game.Query.optional(EnemyData),
    playerCombat: Game.Query.optional(PlayerCombatState),
    playerStats: Game.Query.optional(PlayerStats),
  },
  resources: {
    time: Time,
  },
  services: {
    atlas: AtlasService,
  },
  redrawOn: [ActorVisual, Health, EnemyData, PlayerCombatState, PlayerStats],
  create: ({ renderable, services }) => createActorNode(renderable.kind, services.atlas),
  apply: (node, { renderable, transform, data, resources, services }) => {
    node.position.set(transform.x, transform.y);
    node.zIndex = Math.round(transform.y);
    applyActorVisuals(
      node,
      renderable.kind,
      data.visual.get(),
      data.health?.get(),
      data.enemyData?.get(),
      data.playerCombat?.get(),
      resources.time.get(),
      services.atlas,
    );
  },
});

export const InterpolateActors = RenderSync.interpolate(Game, {
  name: 'Emberkeep/InterpolateActors',
  registry: ActorNodes,
  previous: Transform2D.PreviousTransform2D,
  current: Transform2D.Transform2D,
  clock: RenderClock,
  blend: transform2DLerp,
  place: (node, blended) => {
    node.position.set(blended.x, blended.y);
    node.zIndex = Math.round(blended.y);
  },
});

export const SyncProjectiles = RenderSync.system(Game, {
  name: 'Emberkeep/SyncProjectiles',
  renderable: ProjectileRenderable,
  transform: Transform2D.Transform2D,
  registry: ProjectileNodes,
  services: {
    atlas: AtlasService,
  },
  create: ({ renderable, services }) => {
    const root = new Container();
    const frameName = renderable.kind === 'arrow' ? 'proj_arrow' : 'proj_shadow_bolt';
    const sprite = new Sprite(services.atlas.frame(frameName));
    sprite.anchor.set(0.5, 0.5);
    if (renderable.reflected) {
      sprite.tint = 0x2ce8f5;
    }
    root.addChild(sprite);
    return root;
  },
  apply: (node, { transform }) => {
    node.position.set(transform.x, transform.y);
    node.rotation = transform.rotation;
  },
});

export const InterpolateProjectiles = RenderSync.interpolate(Game, {
  name: 'Emberkeep/InterpolateProjectiles',
  registry: ProjectileNodes,
  previous: Transform2D.PreviousTransform2D,
  current: Transform2D.Transform2D,
  clock: RenderClock,
  blend: transform2DLerp,
  place: (node, blended) => {
    node.position.set(blended.x, blended.y);
    node.rotation = blended.rotation;
  },
});

export const renderSchedule = Game.Schedule(
  SyncActors,
  InterpolateActors,
  SyncProjectiles,
  InterpolateProjectiles,
);

function tileFrameForChar(
  theme: ZoneId,
  ch: string,
  cryptGateUnlocked: boolean,
  bossDefeated: boolean,
): string {
  if (ch === 'G') {
    return cryptGateUnlocked ? 'tile_gate_open' : 'tile_gate_locked';
  }
  if (ch === 'P') {
    return bossDefeated ? 'tile_gate_open' : 'tile_portcullis_locked';
  }
  switch (theme) {
    case 'village':
      if (ch === ',') return 'tile_village_path';
      if (ch === '#') return 'tile_village_wall';
      if (ch === 'T') return 'tile_woods_tree';
      if (ch === 'W') return 'tile_village_water';
      return 'tile_village_cobble';
    case 'woods':
      if (ch === ',') return 'tile_woods_dirt';
      if (ch === '#') return 'tile_woods_ruin';
      if (ch === 'T') return 'tile_woods_tree';
      if (ch === 'W') return 'tile_village_water';
      return 'tile_woods_grass';
    case 'crypt':
      if (ch === ',') return 'tile_crypt_cracked';
      if (ch === '#') return 'tile_crypt_wall';
      if (ch === 'T') return 'tile_crypt_pillar';
      return 'tile_crypt_floor';
    case 'sanctum':
      if (ch === ',') return 'tile_sanctum_trim';
      if (ch === '#') return 'tile_sanctum_wall';
      if (ch === 'T') return 'tile_crypt_pillar';
      if (ch === 'W') return 'tile_village_water';
      return 'tile_sanctum_floor';
  }
}

export interface WorldViewHandle {
  readonly worldCameraRoot: Container;
  readonly fxLayer: Container;
  readonly actorRegistry: NodeRegistry.HierarchicalNodeRegistry<Container>;
  readonly projectileRegistry: NodeRegistry.HierarchicalNodeRegistry<Container>;
  readonly renderClock: { alpha: number };
  triggerZoneCurtain(): void;
  triggerParryPulse(x: number, y: number): void;
  addCameraTrauma(amount: number): void;
  setReducedMotion(enabled: boolean): void;
  resize(screenWidth: number, screenHeight: number): void;
  update(state: EmberkeepViewState, dtSec: number): void;
  dispose(): void;
}

export function createWorldView(params: {
  readonly world2d: Container;
  readonly canvas: HTMLCanvasElement;
  readonly atlas: EmberkeepAtlas;
  readonly onAimAction: (payload: AimActionPayload) => void;
  readonly onFirstUserGesture: () => void;
}): WorldViewHandle {
  const { world2d, canvas, atlas, onAimAction, onFirstUserGesture } = params;

  // World pointer hit layer (sits beneath hudLayer so HUD buttons eat their own clicks!)
  const worldHitLayer = new Container();
  worldHitLayer.eventMode = 'static';
  worldHitLayer.hitArea = new Rectangle(0, 0, 1280, 720);
  world2d.addChild(worldHitLayer);

  const worldCameraRoot = new Container();
  world2d.addChild(worldCameraRoot);

  const tileLayer = new Container();
  const glowLayer = new Container();
  const propLayer = new Container();
  const telegraphLayer = new Graphics();
  const actorLayer = new Container();
  actorLayer.sortableChildren = true;
  const slashLayer = new Container();
  const projectileLayer = new Container();
  const fxLayer = new Container();

  worldCameraRoot.addChild(
    tileLayer,
    glowLayer,
    propLayer,
    telegraphLayer,
    actorLayer,
    slashLayer,
    projectileLayer,
    fxLayer,
  );

  const curtainOverlay = new Graphics();
  curtainOverlay.eventMode = 'none';
  curtainOverlay.alpha = 0;
  world2d.addChild(curtainOverlay);

  const actorRegistry = PixiNodeRegistry.make<Container>(actorLayer);
  const projectileRegistry = PixiNodeRegistry.make<Container>(projectileLayer);
  const renderClock = { alpha: 0 };

  // Slash crescent sprite
  const slashSprite = new Sprite(atlas.frame('fx_slash_arc'));
  slashSprite.anchor.set(0.25, 0.5);
  slashSprite.visible = false;
  slashLayer.addChild(slashSprite);

  // Parry expanding ring sprite
  const parryPulseSprite = new Sprite(atlas.frame('fx_parry_ring'));
  parryPulseSprite.anchor.set(0.5, 0.5);
  parryPulseSprite.visible = false;
  slashLayer.addChild(parryPulseSprite);
  let parryPulseTimer = 0;

  // Dynamic prop references for lightweight animation & state swaps
  let renderedZoneKey = '';
  const brazierSprites: Sprite[] = [];
  const shrineSprites: Sprite[] = [];
  const glowDiscs: Graphics[] = [];
  const chestSprites = new Map<string, { sprite: Sprite; isKey: boolean; opened: boolean }>();

  let screenW = 1280;
  let screenH = 720;
  let pixelScale = 3;
  let camX = 232;
  let camY = 184;
  let snapCameraNext = true;
  let animClockSec = 0;
  let curtainAlpha = 0;
  let trauma = 0;
  let reducedMotion = false;
  let hadTelegraphs = false;

  // Track latest player coords for mouse aim vector calculation
  let lastPlayerX = 232;
  let lastPlayerY = 184;
  let lastFlowTag: EmberkeepViewState['flow']['tag'] = 'Title';
  let rightButtonHeld = false;

  const computeAimFromEvent = (e: FederatedPointerEvent) => {
    const local = worldCameraRoot.toLocal(e.global);
    const dx = local.x - lastPlayerX;
    const dy = local.y - lastPlayerY;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) {
      return { dirX: 0, dirY: 1 };
    }
    return { dirX: dx / len, dirY: dy / len };
  };

  const onContextMenu = (ev: MouseEvent) => {
    ev.preventDefault();
  };
  canvas.addEventListener('contextmenu', onContextMenu);

  const onPointerDown = (e: FederatedPointerEvent) => {
    onFirstUserGesture();
    if (lastFlowTag !== 'Playing') return;
    const aim = computeAimFromEvent(e);
    if (e.button === 0) {
      onAimAction({ _tag: 'attack', dirX: aim.dirX, dirY: aim.dirY });
    } else if (e.button === 2) {
      rightButtonHeld = true;
      onAimAction({ _tag: 'shieldSet', held: true, dirX: aim.dirX, dirY: aim.dirY });
    }
  };

  const onGlobalPointerMove = (e: FederatedPointerEvent) => {
    if (!rightButtonHeld || lastFlowTag !== 'Playing') return;
    const aim = computeAimFromEvent(e);
    onAimAction({ _tag: 'shieldSet', held: true, dirX: aim.dirX, dirY: aim.dirY });
  };

  const onPointerUp = (e: FederatedPointerEvent) => {
    if (rightButtonHeld && (e.button === 2 || e.buttons === 0)) {
      rightButtonHeld = false;
      const aim = computeAimFromEvent(e);
      onAimAction({ _tag: 'shieldSet', held: false, dirX: aim.dirX, dirY: aim.dirY });
    }
  };

  worldHitLayer.on('pointerdown', onPointerDown);
  worldHitLayer.on('globalpointermove', onGlobalPointerMove);
  worldHitLayer.on('pointerup', onPointerUp);
  worldHitLayer.on('pointerupoutside', onPointerUp);

  function clearContainerSafe(container: Container): void {
    const children = container.removeChildren();
    for (const child of children) {
      child.destroy({ children: true });
    }
  }

  function rebuildZoneGeometry(
    zoneId: ZoneId,
    cryptGateUnlocked: boolean,
    bossDefeated: boolean,
  ): void {
    clearContainerSafe(tileLayer);
    clearContainerSafe(glowLayer);
    clearContainerSafe(propLayer);
    brazierSprites.length = 0;
    shrineSprites.length = 0;
    glowDiscs.length = 0;
    chestSprites.clear();

    const zone = getZoneDef(zoneId);
    const ts = DEFAULT_TUNING.tileSize;

    // 1. Build tile sprites
    for (let row = 0; row < zone.grid.length; row++) {
      const line = zone.grid[row]!;
      for (let col = 0; col < line.length; col++) {
        const ch = line[col]!;
        const frame = tileFrameForChar(zone.theme, ch, cryptGateUnlocked, bossDefeated);
        const tile = new Sprite(atlas.frame(frame));
        tile.position.set(col * ts, row * ts);
        if (zone.theme === 'sanctum' && ch === 'W') {
          tile.tint = 0x3a4466;
        }
        tileLayer.addChild(tile);
      }
    }

    // 2. Crypt north stairs accent + village signpost
    if (zoneId === 'crypt') {
      const stairsL = new Sprite(atlas.frame('prop_stairs_up'));
      stairsL.position.set(14 * ts, 0);
      propLayer.addChild(stairsL);
      const stairsR = new Sprite(atlas.frame('prop_stairs_up'));
      stairsR.position.set(15 * ts, 0);
      propLayer.addChild(stairsR);
    } else if (zoneId === 'village') {
      const signpost = new Sprite(atlas.frame('prop_signpost'));
      signpost.anchor.set(0.5, 0.5);
      signpost.position.set(424, 136);
      propLayer.addChild(signpost);
    }

    // 3. Interactable props (Shrine & Blacksmith Anvil)
    for (const item of zone.interactables) {
      if (item.kind === 'shrine') {
        const sprite = new Sprite(atlas.frame('prop_shrine_0'));
        sprite.anchor.set(0.5, 0.5);
        sprite.position.set(item.x, item.y);
        propLayer.addChild(sprite);
        shrineSprites.push(sprite);

        const glow = new Graphics()
          .circle(0, 0, 26)
          .fill({ color: 0x2ce8f5, alpha: 0.045 })
          .circle(0, 0, 18)
          .fill({ color: 0x2ce8f5, alpha: 0.075 })
          .circle(0, 0, 10)
          .fill({ color: 0xfeae34, alpha: 0.12 });
        glow.position.set(item.x, item.y);
        glow.blendMode = 'add';
        glowLayer.addChild(glow);
        glowDiscs.push(glow);
      } else if (item.kind === 'forge') {
        const sprite = new Sprite(atlas.frame('prop_anvil'));
        sprite.anchor.set(0.5, 0.5);
        sprite.position.set(item.x, item.y);
        propLayer.addChild(sprite);
      }
    }

    // 4. Braziers & warm firelight glows
    for (const brazier of zone.braziers) {
      const sprite = new Sprite(atlas.frame('prop_brazier_0'));
      sprite.anchor.set(0.5, 0.5);
      sprite.position.set(brazier.x, brazier.y);
      propLayer.addChild(sprite);
      brazierSprites.push(sprite);

      const glow = new Graphics()
        .circle(0, 0, 22)
        .fill({ color: 0xf77622, alpha: 0.045 })
        .circle(0, 0, 15)
        .fill({ color: 0xf77622, alpha: 0.08 })
        .circle(0, 0, 8)
        .fill({ color: 0xfee761, alpha: 0.13 });
      glow.position.set(brazier.x, brazier.y - 2);
      glow.blendMode = 'add';
      glowLayer.addChild(glow);
      glowDiscs.push(glow);
    }

    // 5. Chests
    for (const chest of zone.chests) {
      const isKey = chest.grantsCryptKey === true;
      const sprite = new Sprite(
        atlas.frame(isKey ? 'prop_key_chest_closed' : 'prop_chest_closed'),
      );
      sprite.anchor.set(0.5, 0.5);
      sprite.position.set(chest.x, chest.y);
      propLayer.addChild(sprite);
      chestSprites.set(chest.id, { sprite, isKey, opened: false });
    }
  }

  function redrawTelegraphs(telegraphs: readonly TelegraphView[]): void {
    telegraphLayer.clear();
    if (telegraphs.length === 0) return;

    for (const tg of telegraphs) {
      const fillAlpha = 0.16 + tg.progress * 0.28;
      if (tg.kind === 'warden_charge') {
        const dx = tg.targetX - tg.x;
        const dy = tg.targetY - tg.y;
        const len = Math.max(12, Math.hypot(dx, dy));
        const nx = -tg.dirY * 11;
        const ny = tg.dirX * 11;
        const ex = tg.x + tg.dirX * len;
        const ey = tg.y + tg.dirY * len;
        telegraphLayer
          .poly([
            tg.x + nx,
            tg.y + ny,
            ex + nx,
            ey + ny,
            ex - nx,
            ey - ny,
            tg.x - nx,
            tg.y - ny,
          ])
          .fill({ color: 0xb55088, alpha: fillAlpha })
          .stroke({ color: 0xe43b44, width: 1, alpha: 0.85 });
      } else if (tg.kind === 'arrow' || tg.kind === 'warden_volley') {
        const lineColor = tg.kind === 'warden_volley' ? 0xb55088 : 0xe43b44;
        const rayLen = tg.kind === 'warden_volley' ? 80 : 105;
        telegraphLayer
          .moveTo(tg.x, tg.y)
          .lineTo(tg.x + tg.dirX * rayLen, tg.y + tg.dirY * rayLen)
          .stroke({ color: lineColor, width: 1.5, alpha: 0.35 + tg.progress * 0.55 });
      } else {
        // Melee / Warden cleave ground sector
        const radius =
          tg.kind === 'warden_cleave' ? DEFAULT_TUNING.enemies.warden.cleaveRange : 22;
        const halfArc =
          ((tg.kind === 'warden_cleave' ? DEFAULT_TUNING.enemies.warden.cleaveArcDeg : 115) *
            0.5 *
            Math.PI) /
          180;
        const centerAngle = Math.atan2(tg.dirY, tg.dirX);
        telegraphLayer
          .moveTo(tg.x, tg.y)
          .arc(tg.x, tg.y, radius, centerAngle - halfArc, centerAngle + halfArc)
          .closePath()
          .fill({ color: 0xe43b44, alpha: fillAlpha })
          .stroke({ color: 0xfeae34, width: 1, alpha: 0.75 });
      }
    }
  }

  function resize(w: number, h: number): void {
    screenW = Math.max(1, w);
    screenH = Math.max(1, h);
    pixelScale = Math.max(2, Math.min(4, Math.floor(Math.min(screenW / 256, screenH / 176))));
    worldCameraRoot.scale.set(pixelScale);
    worldHitLayer.hitArea = new Rectangle(0, 0, screenW, screenH);
    curtainOverlay.clear().rect(0, 0, screenW, screenH).fill(0x181425);
  }

  return {
    worldCameraRoot,
    fxLayer,
    actorRegistry,
    projectileRegistry,
    renderClock,
    triggerZoneCurtain(): void {
      snapCameraNext = true;
      curtainAlpha = 0.85;
    },
    triggerParryPulse(x: number, y: number): void {
      parryPulseSprite.position.set(x, y - 2);
      parryPulseSprite.visible = true;
      parryPulseTimer = 0.22;
    },
    addCameraTrauma(amount: number): void {
      if (reducedMotion) return;
      trauma = Math.min(1, trauma + amount);
    },
    setReducedMotion(enabled: boolean): void {
      reducedMotion = enabled;
      if (enabled) {
        trauma = 0;
      }
    },
    resize,
    update(state: EmberkeepViewState, dtSec: number): void {
      animClockSec += dtSec;
      lastPlayerX = state.player.x;
      lastPlayerY = state.player.y;
      lastFlowTag = state.flow.tag;
      if (lastFlowTag !== 'Playing') {
        rightButtonHeld = false;
      }

      // 1. Rebuild zone tiles/props only when zone or gate/boss flags change
      const zoneKey = `${state.zoneId}:${state.player.cryptGateUnlocked ? 1 : 0}:${state.questStage === 'victory' ? 1 : 0}`;
      if (zoneKey !== renderedZoneKey) {
        renderedZoneKey = zoneKey;
        rebuildZoneGeometry(
          state.zoneId,
          state.player.cryptGateUnlocked,
          state.questStage === 'victory',
        );
        snapCameraNext = true;
      }

      // 2. Sync chest lids cleanly
      for (const chest of state.chests) {
        const entry = chestSprites.get(chest.id);
        if (entry && entry.opened !== chest.opened) {
          entry.opened = chest.opened;
          entry.sprite.texture = atlas.frame(
            chest.opened
              ? 'prop_chest_open'
              : entry.isKey
                ? 'prop_key_chest_closed'
                : 'prop_chest_closed',
          );
        }
      }

      // 3. Soft flickering braziers & shrine embers
      const flameFrame = Math.floor(animClockSec * 4.5) % 2;
      const brazierTex = atlas.frame(`prop_brazier_${flameFrame}`);
      for (const s of brazierSprites) {
        s.texture = brazierTex;
      }
      const shrineTex = atlas.frame(`prop_shrine_${flameFrame}`);
      for (const s of shrineSprites) {
        s.texture = shrineTex;
      }
      const glowScale = 0.96 + Math.sin(animClockSec * 6) * 0.05;
      for (const g of glowDiscs) {
        g.scale.set(glowScale);
      }

      // 4. Telegraph ground indicators (avoid per-frame clear when idle)
      if (state.telegraphs.length > 0) {
        redrawTelegraphs(state.telegraphs);
        hadTelegraphs = true;
      } else if (hadTelegraphs) {
        telegraphLayer.clear();
        hadTelegraphs = false;
      }

      // 5. Knight sword slash arc crescent
      if (state.player.combatTag === 'active') {
        slashSprite.visible = true;
        const baseAngle = Math.atan2(state.player.attackDirY, state.player.attackDirX);
        const sweepOffset = (state.player.attackProgress - 0.5) * 0.9;
        slashSprite.position.set(
          state.player.x + state.player.attackDirX * 8,
          state.player.y + state.player.attackDirY * 8 - 2,
        );
        slashSprite.rotation = baseAngle + sweepOffset;
        slashSprite.tint = BLADE_TINTS[Math.min(3, state.player.bladeTier)] ?? 0xc0cbdc;
        slashSprite.alpha = 0.95;
      } else {
        slashSprite.visible = false;
      }

      // 6. Expanding parry ring pulse
      if (parryPulseTimer > 0) {
        parryPulseTimer = Math.max(0, parryPulseTimer - dtSec);
        const p = 1 - parryPulseTimer / 0.22;
        parryPulseSprite.scale.set(0.8 + p * 0.75);
        parryPulseSprite.alpha = Math.max(0, 1 - p);
        if (parryPulseTimer <= 0) {
          parryPulseSprite.visible = false;
        }
      }

      // 7. Zone transition dark curtain fade
      if (curtainAlpha > 0) {
        curtainAlpha = Math.max(0, curtainAlpha - dtSec / 0.18);
        curtainOverlay.alpha = curtainAlpha;
      }

      // 8. Smooth pixel-snapped camera follow + restrained trauma shake
      const targetCamX = state.player.x;
      const targetCamY = state.player.y;
      if (snapCameraNext) {
        camX = targetCamX;
        camY = targetCamY;
        snapCameraNext = false;
      } else {
        camX = Scalar.decayToward(camX, targetCamX, DEFAULT_TUNING.juice.cameraFollowRate, dtSec);
        camY = Scalar.decayToward(camY, targetCamY, DEFAULT_TUNING.juice.cameraFollowRate, dtSec);
      }

      const viewArtW = screenW / pixelScale;
      const viewArtH = screenH / pixelScale;
      let clampedX = camX;
      let clampedY = camY;
      if (viewArtW >= WORLD_WIDTH) {
        clampedX = WORLD_WIDTH * 0.5;
      } else {
        const halfW = viewArtW * 0.5;
        clampedX = Math.max(halfW, Math.min(WORLD_WIDTH - halfW, clampedX));
      }
      if (viewArtH >= WORLD_HEIGHT) {
        clampedY = WORLD_HEIGHT * 0.5;
      } else {
        const halfH = viewArtH * 0.5;
        clampedY = Math.max(halfH, Math.min(WORLD_HEIGHT - halfH, clampedY));
      }

      let shakeX = 0;
      let shakeY = 0;
      if (trauma > 0 && !reducedMotion) {
        const mag = trauma * trauma * DEFAULT_TUNING.juice.maxShakePixels;
        shakeX = Math.sin(animClockSec * 73) * mag;
        shakeY = Math.cos(animClockSec * 89) * mag;
        trauma = Math.max(0, trauma - DEFAULT_TUNING.juice.traumaDecayPerSec * dtSec);
      }

      const snappedOffsetX = Math.round(screenW * 0.5 - clampedX * pixelScale + shakeX * pixelScale);
      const snappedOffsetY = Math.round(screenH * 0.5 - clampedY * pixelScale + shakeY * pixelScale);
      worldCameraRoot.position.set(snappedOffsetX, snappedOffsetY);
    },
    dispose(): void {
      canvas.removeEventListener('contextmenu', onContextMenu);
      worldHitLayer.off('pointerdown', onPointerDown);
      worldHitLayer.off('globalpointermove', onGlobalPointerMove);
      worldHitLayer.off('pointerup', onPointerUp);
      worldHitLayer.off('pointerupoutside', onPointerUp);
      actorRegistry.clear();
      projectileRegistry.clear();
      clearContainerSafe(tileLayer);
      clearContainerSafe(glowLayer);
      clearContainerSafe(propLayer);
    },
  };
}
