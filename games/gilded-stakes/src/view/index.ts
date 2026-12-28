import { Inspector } from '@typeonce/ritmo';
import { createBroughtRenderer, PIXI } from 'brought/render';
import type { BroughtGameConfig } from 'brought';
import { InspectViewState, type GameRuntime } from '../sim/index.ts';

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

  

  const beacon2D = new PIXI.Graphics()
    .circle(0, 0, 18)
    .fill(0x38bdf8)
    .stroke({ width: 3, color: 0xe0f2fe });
  renderer.world2d.addChild(beacon2D);

  const hudLabel = new PIXI.BitmapText({
    text: "Gilded Stakes",
    style: {
      fontFamily: 'monospace',
      fontSize: 16,
      fill: 0xe2e8f0,
    },
  });
  hudLabel.position.set(16, 14);
  renderer.hudLayer.addChild(hudLabel);

  return {
    backend: renderer.backend,
    sync(runtime: GameRuntime): void {
      const state = Inspector.run(runtime, InspectViewState);
      const first2D = state.actors2D[0];
      if (first2D) {
        beacon2D.position.set(
          renderer.app.screen.width * 0.5 + first2D.x,
          renderer.app.screen.height * 0.5 + first2D.y,
        );
      }
      
      hudLabel.text = `Gilded Stakes | ${renderer.backend.toUpperCase()} | tick ${state.ticks}`;
      renderer.renderFrame();
    },
    dispose(): void {
      renderer.dispose();
    },
  };
}
