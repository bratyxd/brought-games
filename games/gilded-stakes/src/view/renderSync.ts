import { Descriptor } from '@typeonce/ritmo';
import { type NodeRegistry, PIXI, RenderSync } from 'brought/render';
import {
  DieActor,
  type DieSlot,
  DieVisual,
  Game,
  LaneToken,
  Transform2DFrag,
} from '../sim/index.ts';
import { FONT_MONO, PALETTE, type ProceduralTextures } from './palette.ts';

export interface DieRenderContext {
  readonly textures: ProceduralTextures;
  readonly onSelectDie: (slot: DieSlot) => void;
  readonly onDieVisualApplied?: (slot: DieSlot, node: PIXI.Container, rollSerial: number) => void;
}

export interface LaneTokenRenderContext {
  readonly textures: ProceduralTextures;
  readonly onTokenCreated?: (node: PIXI.Container) => void;
}

// Strictly ONE dedicated NodeRegistry service per RenderSync.system
export const DiceRegistryService = Descriptor.Service<
  NodeRegistry.HierarchicalNodeRegistry<PIXI.Container>
>()('Game/DiceRegistry');

export const LaneTokenRegistryService = Descriptor.Service<
  NodeRegistry.HierarchicalNodeRegistry<PIXI.Container>
>()('Game/LaneTokenRegistry');

export const DieRenderContextService = Descriptor.Service<DieRenderContext>()(
  'Game/DieRenderContext',
);

export const LaneTokenRenderContextService = Descriptor.Service<LaneTokenRenderContext>()(
  'Game/LaneTokenRenderContext',
);

interface DieNodeParts {
  readonly aura: PIXI.Graphics;
  readonly border: PIXI.Graphics;
  readonly sprite: PIXI.Sprite;
  readonly keyTag: PIXI.BitmapText;
  readonly surgeBadge: PIXI.BitmapText;
  lastRollSerial: number;
}

const DIE_PARTS = new WeakMap<PIXI.Container, DieNodeParts>();

export const SyncRolledDice = RenderSync.system(Game, {
  name: 'Game/SyncRolledDice',
  renderable: DieActor,
  transform: Transform2DFrag.Transform2D,
  registry: DiceRegistryService,
  select: {
    visual: Game.Query.read(DieVisual),
  },
  services: {
    ctx: DieRenderContextService,
  },
  redrawOn: [DieVisual],
  create: ({ renderable, services }) => {
    const container = new PIXI.Container();
    container.label = `die-${renderable.slot}`;

    const aura = new PIXI.Graphics();
    aura.roundRect(-41, -45, 82, 82, 16).fill({ color: PALETTE.brassBright, alpha: 0.25 });
    aura.visible = false;

    const border = new PIXI.Graphics();

    const sprite = new PIXI.Sprite(services.ctx.textures.dieActive[1]);
    sprite.anchor.set(0.5);
    sprite.position.set(0, -4);

    const keyTag = new PIXI.BitmapText({
      text: renderable.slot === 0 ? '[1]' : '[2]',
      style: {
        fontFamily: FONT_MONO,
        fontSize: 12,
        fill: PALETTE.ivory,
      },
    });
    keyTag.anchor.set(0.5);
    keyTag.position.set(0, 40);

    const surgeBadge = new PIXI.BitmapText({
      text: '+2',
      style: {
        fontFamily: FONT_MONO,
        fontSize: 12,
        fill: PALETTE.brassBright,
      },
    });
    surgeBadge.anchor.set(0.5);
    surgeBadge.position.set(28, -36);
    surgeBadge.visible = false;

    container.addChild(aura, border, sprite, keyTag, surgeBadge);
    container.hitArea = new PIXI.Rectangle(-38, -42, 76, 86);

    const slot = renderable.slot;
    container.on('pointertap', () => {
      services.ctx.onSelectDie(slot);
    });

    DIE_PARTS.set(container, {
      aura,
      border,
      sprite,
      keyTag,
      surgeBadge,
      lastRollSerial: -1,
    });

    return container;
  },
  apply: (node, { renderable, transform, data, services }) => {
    const visual = data.visual.get();
    const parts = DIE_PARTS.get(node);
    if (!parts) return;

    node.position.set(transform.x, transform.y);
    node.visible = visual.visible;

    const clickable = visual.visible && visual.valid && visual.ownerSide === 'player';
    node.eventMode = clickable ? 'static' : 'none';
    node.cursor = clickable ? 'pointer' : 'default';

    if (!visual.visible) {
      parts.lastRollSerial = visual.rollSerial;
      return;
    }

    parts.sprite.texture = visual.valid
      ? services.ctx.textures.dieActive[visual.face] ?? services.ctx.textures.dieActive[1]!
      : services.ctx.textures.dieMuted[visual.face] ?? services.ctx.textures.dieMuted[1]!;

    parts.aura.visible = visual.isDoubles && visual.valid;
    parts.surgeBadge.visible = visual.isDoubles && visual.valid;

    parts.border.clear();
    if (visual.selected && visual.valid) {
      const ringColor = visual.ownerSide === 'player' ? PALETTE.brassBright : PALETTE.aiCrimsonBright;
      parts.border.roundRect(-38, -42, 76, 76, 15).stroke({ width: 3.5, color: ringColor });
    } else if (!visual.valid) {
      parts.border.roundRect(-36, -40, 72, 72, 14).stroke({ width: 2, color: PALETTE.raidCrimson, alpha: 0.7 });
    } else {
      parts.border.roundRect(-36, -40, 72, 72, 14).stroke({ width: 1.5, color: PALETTE.brassDark, alpha: 0.7 });
    }

    parts.keyTag.visible = visual.ownerSide === 'player';
    parts.keyTag.tint = visual.selected ? PALETTE.brassBright : visual.valid ? PALETTE.ivory : PALETTE.textMuted;

    if (parts.lastRollSerial !== visual.rollSerial) {
      parts.lastRollSerial = visual.rollSerial;
      services.ctx.onDieVisualApplied?.(renderable.slot, node, visual.rollSerial);
    }
  },
});

export const SyncLaneTokens = RenderSync.system(Game, {
  name: 'Game/SyncLaneTokens',
  renderable: LaneToken,
  transform: Transform2DFrag.Transform2D,
  registry: LaneTokenRegistryService,
  services: {
    ctx: LaneTokenRenderContextService,
  },
  create: ({ renderable, services }) => {
    const container = new PIXI.Container();
    container.label = `token-${renderable.lane}-${renderable.slotIndex}`;
    container.eventMode = 'none';

    const accent =
      renderable.lane === 'vault'
        ? PALETTE.goldFill
        : renderable.lane === 'ward'
          ? PALETTE.wardTeal
          : PALETTE.raidCrimson;

    const frame = new PIXI.Graphics();
    frame
      .roundRect(-12, -20, 24, 24, 5)
      .fill(PALETTE.feltRecess)
      .stroke({ width: renderable.isDoubles ? 2 : 1.4, color: renderable.isDoubles ? PALETTE.brassBright : accent });

    const pipSprite = new PIXI.Sprite(
      services.ctx.textures.miniDie[renderable.pip] ?? services.ctx.textures.miniDie[1]!,
    );
    pipSprite.anchor.set(0.5);
    pipSprite.scale.set(0.78);
    pipSprite.position.set(0, -8);

    const powerTag = new PIXI.BitmapText({
      text: `+${renderable.power}`,
      style: {
        fontFamily: FONT_MONO,
        fontSize: 10,
        fill: renderable.isDoubles ? PALETTE.brassBright : PALETTE.ivory,
      },
    });
    powerTag.anchor.set(0.5);
    powerTag.position.set(0, 10);

    container.addChild(frame, pipSprite, powerTag);
    services.ctx.onTokenCreated?.(container);

    return container;
  },
  apply: (node, { transform }) => {
    node.position.set(transform.x, transform.y);
  },
});

export const renderSchedule = Game.Schedule(SyncRolledDice, SyncLaneTokens);
