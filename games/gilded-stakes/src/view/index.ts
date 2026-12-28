import { Inspector } from '@typeonce/ritmo';
import type { BroughtGameConfig } from 'brought';
import { createBroughtRenderer, PIXI } from 'brought/render';
import { type GameRuntime, InspectViewState } from '../sim/index.ts';

export interface GameViewHandle {
  readonly backend: 'webgpu' | 'webgl';
  sync(runtime: GameRuntime): void;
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

  const hudLabel = new PIXI.BitmapText({
    text: 'Gilded Stakes',
    style: {
      fontFamily: 'monospace',
      fontSize: 16,
      fill: 0xf4ecd8,
    },
  });
  hudLabel.position.set(16, 14);
  renderer.hudLayer.addChild(hudLabel);

  return {
    backend: renderer.backend,
    sync(runtime: GameRuntime): void {
      const state = Inspector.run(runtime, InspectViewState);
      hudLabel.text = `Gilded Stakes | ${renderer.backend.toUpperCase()} | ${state.flow._tag} | Turn ${state.turn.turnNumber}`;
      renderer.renderFrame();
    },
    dispose(): void {
      renderer.dispose();
    },
  };
}
