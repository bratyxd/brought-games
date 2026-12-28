import { Inspector } from '@typeonce/ritmo';
import type { BroughtGameConfig } from 'brought';
import { createBroughtRenderer, PIXI } from 'brought/render';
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

  const hudLabel = new PIXI.BitmapText({
    text: 'ASHLINE',
    style: {
      fontFamily: 'monospace',
      fontSize: 16,
      fill: 0xf5e6b8,
    },
  });
  hudLabel.position.set(16, 14);
  renderer.hudLayer.addChild(hudLabel);

  return {
    backend: renderer.backend,
    sync(runtime: GameRuntime): void {
      const state = Inspector.run(runtime, InspectViewState);
      hudLabel.text = `ASHLINE | ${renderer.backend.toUpperCase()} | ${state.flow} | step ${state.step}`;
      renderer.renderFrame();
    },
    dispose(): void {
      renderer.dispose();
    },
  };
}
