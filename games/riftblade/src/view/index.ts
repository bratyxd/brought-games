import type { BroughtGameConfig } from 'brought/core';
import { PIXI } from 'brought/render';
import {
  PIXI3D,
  Pixi3DNodeRegistry,
  createBroughtRenderer3D,
} from 'brought/render3d';
import type { ViewStateSnapshot } from '../sim/index.ts';

export { createRenderSchedule, RenderClock, Nodes3D } from './render.ts';

export async function createGameView(
  container: HTMLElement,
  config: BroughtGameConfig,
) {
  const renderer = await createBroughtRenderer3D({
    ...config.renderer,
    mount: container,
    resizeTo: container,
    enable3D: true,
  });

  if (renderer.view3d && renderer.world3d) {
    renderer.view3d.camera.position.set(0, 11.5, 17.5);
    renderer.view3d.camera.lookAt({ x: 0, y: 0.8, z: 4 });

    const sun = new PIXI3D.DirectionalLight({ color: 0xfff1d6, intensity: 3.1, castShadow: true });
    sun.position.set(8, 16, 10);
    sun.lookAt({ x: 0, y: 0, z: 0 });
    renderer.world3d.addChild(sun);

    const ambient = new PIXI3D.AmbientLight({ color: 0x89b4fa, intensity: 0.65 });
    renderer.world3d.addChild(ambient);
  }

  const renderClock = { alpha: 0 };
  if (!renderer.world3d) {
    throw new Error('Expected 3D world container when enable3D is true');
  }
  const nodes3D = Pixi3DNodeRegistry.make(renderer.world3d);

  const hudLabel = new PIXI.BitmapText({
    text: 'Riftblade',
    style: {
      fontFamily: 'monospace',
      fontSize: 16,
      fill: 0xf8fafc,
    },
  });
  hudLabel.position.set(16, 14);
  renderer.hudLayer.addChild(hudLabel);

  return {
    backend: renderer.backend,
    canvas: renderer.app.canvas,
    view3d: renderer.view3d,
    renderClock,
    nodes3D,
    prepareFrame(alpha: number): void {
      renderClock.alpha = alpha;
    },
    present(snapshot: ViewStateSnapshot): void {
      hudLabel.text = `Riftblade | ${renderer.backend.toUpperCase()} | ${snapshot.flow} | tick ${snapshot.ticks}`;
      renderer.renderFrame();
    },
    dispose(): void {
      nodes3D.clear();
      renderer.dispose();
    },
  };
}
