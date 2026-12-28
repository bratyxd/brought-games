import { Inspector } from 'brought/core';
import { createBroughtRenderer, PIXI } from 'brought/render';
import type { BroughtGameConfig } from 'brought';
import { InspectViewState, type GameRuntime } from '../sim/index.ts';

export interface GameViewHandle {
  readonly backend: 'webgpu' | 'webgl';
  sync(runtime: GameRuntime, alpha?: number): void;
  dispose(): void;
}

export async function createGameView(
  container: HTMLElement,
  config: BroughtGameConfig,
): Promise<GameViewHandle> {
  const renderer = await createBroughtRenderer({
    ...config.renderer,
    mount: container,
    resizeTo: container,
    enable3D: false,
  });

  const knightMarker = new PIXI.Graphics()
    .circle(0, 0, 8)
    .fill(0xc0cbdc)
    .stroke({ width: 2, color: 0x181425 });
  renderer.world2d.addChild(knightMarker);

  const hudLabel = new PIXI.BitmapText({
    text: 'Emberkeep',
    style: {
      fontFamily: 'monospace',
      fontSize: 16,
      fill: 0xead4aa,
    },
  });
  hudLabel.position.set(16, 14);
  renderer.hudLayer.addChild(hudLabel);

  return {
    backend: renderer.backend,
    sync(runtime: GameRuntime): void {
      const state = Inspector.run(runtime, InspectViewState);
      knightMarker.position.set(state.player.x, state.player.y);
      hudLabel.text = `Emberkeep | ${state.flow.tag} | ${state.zoneId} | HP ${state.player.hp}/${state.player.maxHp}`;
      renderer.renderFrame();
    },
    dispose(): void {
      renderer.dispose();
    },
  };
}
