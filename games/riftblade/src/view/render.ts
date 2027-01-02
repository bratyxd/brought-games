import { Descriptor } from 'brought/core';
import {
  RenderSync,
  type NodeRegistry,
} from 'brought/render';
import {
  PIXI3D,
  applyTransform3D,
  blendTransform3D,
} from 'brought/render3d';
import {
  Audio,
  Renderable3D,
  SfxEvent,
  transform3D,
  type BoundGame,
} from '../sim/index.ts';

export const RenderClock = Descriptor.Service<{ readonly alpha: number }>()('Game/RenderClock');
export const Nodes3D = Descriptor.Service<
  NodeRegistry.HierarchicalNodeRegistry<PIXI3D.Container3D>
>()('Game/Nodes3D');

export function createRenderSchedule(Game: BoundGame) {
  const Sync3D = RenderSync.system(Game, {
    name: 'Game/Sync3D',
    renderable: Renderable3D,
    registry: Nodes3D,
    create: ({ renderable }) => {
      const colorByKind: Record<string, number> = {
        hero: 0x38bdf8,
        enemy_stalker: 0xef4444,
        enemy_caster: 0xf97316,
        enemy_sentinel: 0xdc2626,
        boss_warden: 0x9333ea,
        riftblade: 0x22d3ee,
        shrine: 0xfacc15,
        pillar: 0xcbd5e1,
        gate: 0x60a5fa,
        xp_shard: 0x34d399,
      };
      return new PIXI3D.Mesh3D({
        geometry: new PIXI3D.CubeGeometry({ width: 1.0, height: 1.4, depth: 1.0 }),
        material: new PIXI3D.Material3D({
          baseColor: colorByKind[renderable.kind] ?? 0x94a3b8,
          metallic: 0.2,
          roughness: 0.45,
        }),
      });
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
        services.audio.play(evt.cue, { channel: 'sfx' });
      }
    },
  );

  return Game.Schedule(Sync3D, Interpolate3D, PlayAudioEvents);
}
